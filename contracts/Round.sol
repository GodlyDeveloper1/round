// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @notice QIE ID record store (free names and paid names share this interface).
interface IQieNameStore {
    function resolveCurrency(string calldata domain, string calldata currency) external view returns (address);
}

/// @title Round — rotating savings circles that enforce themselves.
/// @notice N members each pay `contribution` QUSDC every period; one member takes the whole pot each
///         period, in an order fixed at creation. Every member posts a deposit. Missed payments are
///         covered from the defaulter's deposit so the pot stays whole; a member who has already
///         collected and then misses forfeits that deposit to the members they owe. Nobody — not the
///         creator, not Round — ever holds the money: it sits in this contract and moves by rule.
contract Round is ReentrancyGuard {
    using SafeERC20 for IERC20;

    enum Status { Forming, Active, Completed, Cancelled }

    struct Circle {
        string title;
        address creator;
        uint256 contribution;   // per member, per period (token units)
        uint256 deposit;        // per member
        uint64 periodLength;    // seconds
        uint64 joinDeadline;    // all members must join by this time
        uint64 start;           // set when the last member joins
        uint8 size;
        uint8 period;           // current period index (0-based); == size when finished
        uint8 joinedCount;
        uint8 paidCount;        // payments received for the current period
        bool blockDefaulters;
        Status status;
    }

    struct Member {
        bool joined;
        bool collected;
        bool defaulted;         // missed a payment that their deposit could not, or should not, absorb
        bool withdrawn;
        uint256 depositLeft;
        uint256 owedBack;       // deposit drawn to cover misses before collecting; repaid from own payout
        uint256 unpaid;         // shortfall nobody covered; withheld from own payout for those shorted
    }

    struct Reputation {
        uint32 circlesJoined;
        uint32 circlesCompleted; // finished a circle with no default
        uint32 onTimePayments;
        uint32 missedPayments;
        uint32 defaults;         // circles where the member defaulted
    }

    uint8 public constant MAX_MEMBERS = 24;
    uint64 public constant MIN_PERIOD = 60;

    IERC20 public immutable token;        // QUSDC on QIE mainnet
    IQieNameStore public immutable freeNames;
    IQieNameStore public immutable paidNames;

    uint256 public circleCount;
    mapping(uint256 => Circle) internal _circles;
    mapping(uint256 => address[]) internal _order;      // payout order
    mapping(uint256 => string[]) internal _names;       // QIE ID per slot ("" if invited by address)
    mapping(uint256 => mapping(address => Member)) internal _members;
    mapping(uint256 => mapping(address => uint8)) internal _slot; // index + 1
    mapping(uint256 => mapping(uint256 => mapping(address => bool))) public paid;          // circle => period => member
    mapping(uint256 => mapping(uint256 => mapping(address => uint256))) public shortBy;    // circle => period => member
    mapping(uint256 => mapping(uint256 => uint256)) public potPaid;                         // circle => period => amount sent
    mapping(address => Reputation) public reputation;
    mapping(address => uint256[]) internal _circlesOf;

    event CircleCreated(uint256 indexed id, address indexed creator, string title);
    event Joined(uint256 indexed id, address indexed member, uint256 deposit);
    event Started(uint256 indexed id, uint64 start);
    event Contributed(uint256 indexed id, uint256 indexed period, address indexed member, uint256 amount);
    event CoveredFromDeposit(uint256 indexed id, uint256 indexed period, address indexed member, uint256 amount, bool forfeited);
    event Shortfall(uint256 indexed id, uint256 indexed period, address indexed member, uint256 amount);
    event Defaulted(uint256 indexed id, address indexed member);
    event Payout(uint256 indexed id, uint256 indexed period, address indexed recipient, uint256 amount);
    event Restitution(uint256 indexed id, address indexed from, address indexed to, uint256 amount);
    event Completed(uint256 indexed id);
    event Cancelled(uint256 indexed id);
    event Withdrawn(uint256 indexed id, address indexed member, uint256 amount);

    error BadParams();
    error NameNotFound(string name);
    error DuplicateMember(address member);
    error NotInvited();
    error AlreadyJoined();
    error WrongStatus();
    error TooLate();
    error TooEarly();
    error AlreadyPaid();
    error HasDefaulted();
    error NothingToWithdraw();

    constructor(IERC20 token_, IQieNameStore freeNames_, IQieNameStore paidNames_) {
        token = token_;
        freeNames = freeNames_;
        paidNames = paidNames_;
    }

    // ───────────────────────────── QIE ID ─────────────────────────────

    /// @notice Resolve a QIE ID (e.g. "ada.qie") to its QIE address. Free names first, then paid.
    function resolve(string memory name) public view returns (address a) {
        try freeNames.resolveCurrency(name, "qie") returns (address r) { a = r; } catch {}
        if (a != address(0)) return a;
        try paidNames.resolveCurrency(name, "qie") returns (address r) { a = r; } catch {}
    }

    // ───────────────────────────── Lifecycle ─────────────────────────────

    struct Terms {
        uint256 contribution;     // per member, per period (QUSDC, 6 decimals)
        uint64 periodLength;      // seconds
        uint64 joinWindow;        // seconds everyone has to join
        uint8 depositMultiplier;  // deposit = contribution * depositMultiplier (>= 1)
        bool blockDefaulters;     // refuse anyone with a recorded Round default
    }

    /// @param qieIds QIE IDs in payout order (e.g. "ada.qie"). Use "" for a slot invited by raw address.
    /// @param addrs Fallback addresses, used only where qieIds[i] is "". Same length as names.
    function createCircle(string calldata title, string[] calldata qieIds, address[] calldata addrs, Terms calldata t)
        external
        returns (uint256 id)
    {
        uint256 n = qieIds.length;
        if (n < 2 || n > MAX_MEMBERS || addrs.length != n || t.contribution == 0 || t.periodLength < MIN_PERIOD
            || t.joinWindow == 0 || t.depositMultiplier == 0) revert BadParams();

        id = ++circleCount;
        Circle storage c = _circles[id];
        c.title = title;
        c.creator = msg.sender;
        c.contribution = t.contribution;
        c.deposit = t.contribution * t.depositMultiplier;
        c.periodLength = t.periodLength;
        c.joinDeadline = uint64(block.timestamp) + t.joinWindow;
        c.size = uint8(n);
        c.blockDefaulters = t.blockDefaulters;

        for (uint256 i; i < n; ++i) _addMember(id, qieIds[i], addrs[i], i);
        emit CircleCreated(id, msg.sender, title);
    }

    function _addMember(uint256 id, string calldata name, address fallbackAddr, uint256 i) internal {
        address a;
        if (bytes(name).length > 0) {
            a = resolve(name);
            if (a == address(0)) revert NameNotFound(name);
        } else {
            a = fallbackAddr;
            if (a == address(0)) revert BadParams();
        }
        if (_slot[id][a] != 0) revert DuplicateMember(a);
        _slot[id][a] = uint8(i + 1);
        _order[id].push(a);
        _names[id].push(name);
        _circlesOf[a].push(id);
    }

    /// @notice Accept your invitation by posting the deposit. Starts the circle once everyone is in.
    function join(uint256 id) external nonReentrant {
        Circle storage c = _circles[id];
        if (c.status != Status.Forming) revert WrongStatus();
        if (block.timestamp > c.joinDeadline) revert TooLate();
        if (_slot[id][msg.sender] == 0) revert NotInvited();
        Member storage m = _members[id][msg.sender];
        if (m.joined) revert AlreadyJoined();
        if (c.blockDefaulters && reputation[msg.sender].defaults > 0) revert HasDefaulted();

        token.safeTransferFrom(msg.sender, address(this), c.deposit);
        m.joined = true;
        m.depositLeft = c.deposit;
        reputation[msg.sender].circlesJoined++;
        emit Joined(id, msg.sender, c.deposit);

        if (++c.joinedCount == c.size) {
            c.status = Status.Active;
            c.start = uint64(block.timestamp);
            emit Started(id, c.start);
        }
    }

    /// @notice If not everyone joined in time, anyone can cancel; deposits become withdrawable.
    function cancel(uint256 id) external {
        Circle storage c = _circles[id];
        if (c.status != Status.Forming) revert WrongStatus();
        if (block.timestamp <= c.joinDeadline && msg.sender != c.creator) revert TooEarly();
        c.status = Status.Cancelled;
        emit Cancelled(id);
    }

    /// @notice Pay your share for the current period. The pot pays out automatically on the last share.
    function contribute(uint256 id) external nonReentrant {
        Circle storage c = _circles[id];
        if (c.status != Status.Active) revert WrongStatus();
        if (_slot[id][msg.sender] == 0) revert NotInvited();
        uint256 p = c.period;
        if (paid[id][p][msg.sender]) revert AlreadyPaid();

        token.safeTransferFrom(msg.sender, address(this), c.contribution);
        paid[id][p][msg.sender] = true;
        Reputation storage r = reputation[msg.sender];
        if (block.timestamp <= deadline(id)) r.onTimePayments++; else r.missedPayments++;
        emit Contributed(id, p, msg.sender, c.contribution);

        if (++c.paidCount == c.size) _close(id, c);
    }

    /// @notice After the period deadline, anyone can settle: missed shares are drawn from deposits and
    ///         the pot is paid. Call repeatedly to catch up several overdue periods.
    function settle(uint256 id) external nonReentrant {
        Circle storage c = _circles[id];
        if (c.status != Status.Active) revert WrongStatus();
        if (block.timestamp <= deadline(id)) revert TooEarly();
        _close(id, c);
    }

    /// @notice Take back what is left of your deposit once the circle has finished or was cancelled.
    function withdraw(uint256 id) external nonReentrant {
        Circle storage c = _circles[id];
        if (c.status != Status.Completed && c.status != Status.Cancelled) revert WrongStatus();
        Member storage m = _members[id][msg.sender];
        uint256 amt = m.depositLeft;
        if (amt == 0 || m.withdrawn) revert NothingToWithdraw();
        m.withdrawn = true;
        m.depositLeft = 0;
        token.safeTransfer(msg.sender, amt);
        emit Withdrawn(id, msg.sender, amt);
    }

    // ───────────────────────────── Internals ─────────────────────────────

    function _close(uint256 id, Circle storage c) internal {
        uint256 p = c.period;
        address[] storage ord = _order[id];
        uint256 n = ord.length;
        uint256 C = c.contribution;
        uint256 pot = c.paidCount * C;

        // 1. Cover every missed share for this period.
        if (c.paidCount < n) {
            for (uint256 i; i < n; ++i) {
                address a = ord[i];
                if (paid[id][p][a]) continue;
                Member storage m = _members[id][a];
                reputation[a].missedPayments++;
                uint256 take = m.depositLeft < C ? m.depositLeft : C;
                if (take > 0) {
                    m.depositLeft -= take;
                    pot += take;
                    // Before collecting, the member's own payout will refill the deposit.
                    // After collecting, the deposit is forfeited to the members they owe.
                    bool forfeited = m.collected;
                    if (!forfeited) m.owedBack += take;
                    emit CoveredFromDeposit(id, p, a, take, forfeited);
                    if (forfeited) _markDefault(id, a, m);
                }
                if (take < C) {
                    uint256 s = C - take;
                    shortBy[id][p][a] = s;
                    m.unpaid += s;
                    emit Shortfall(id, p, a, s);
                    _markDefault(id, a, m);
                }
            }
        }

        // 2. Pay the recipient, net of what they owe.
        address rcpt = ord[p];
        Member storage rm = _members[id][rcpt];
        uint256 net = pot;

        if (rm.owedBack > 0) {
            uint256 back = rm.owedBack < net ? rm.owedBack : net;
            rm.owedBack -= back;
            rm.depositLeft += back;
            net -= back;
        }
        if (rm.unpaid > 0) {
            for (uint256 q; q < p && net > 0; ++q) {
                uint256 s = shortBy[id][q][rcpt];
                if (s == 0) continue;
                uint256 amt = s < net ? s : net;
                shortBy[id][q][rcpt] = s - amt;
                rm.unpaid -= amt;
                net -= amt;
                address victim = ord[q];
                token.safeTransfer(victim, amt);
                emit Restitution(id, rcpt, victim, amt);
            }
        }

        rm.collected = true;
        potPaid[id][p] = net;
        if (net > 0) token.safeTransfer(rcpt, net);
        emit Payout(id, p, rcpt, net);

        // 3. Advance.
        c.paidCount = 0;
        c.period = uint8(p + 1);
        if (p + 1 == n) {
            c.status = Status.Completed;
            for (uint256 i; i < n; ++i) {
                Member storage m = _members[id][ord[i]];
                if (!m.defaulted) reputation[ord[i]].circlesCompleted++;
            }
            emit Completed(id);
        }
    }

    function _markDefault(uint256 id, address a, Member storage m) internal {
        if (m.defaulted) return;
        m.defaulted = true;
        reputation[a].defaults++;
        emit Defaulted(id, a);
    }

    // ───────────────────────────── Views ─────────────────────────────

    /// @notice Deadline of the current period (0 if the circle has not started).
    function deadline(uint256 id) public view returns (uint256) {
        Circle storage c = _circles[id];
        if (c.start == 0) return 0;
        return uint256(c.start) + uint256(c.period + 1) * c.periodLength;
    }

    function circle(uint256 id) external view returns (Circle memory) { return _circles[id]; }
    function order(uint256 id) external view returns (address[] memory) { return _order[id]; }
    function names(uint256 id) external view returns (string[] memory) { return _names[id]; }
    function member(uint256 id, address a) external view returns (Member memory) { return _members[id][a]; }
    function circlesOf(address a) external view returns (uint256[] memory) { return _circlesOf[a]; }
    function isInvited(uint256 id, address a) external view returns (bool) { return _slot[id][a] != 0; }

    /// @notice Who has paid in the given period, in payout order.
    function paidStatus(uint256 id, uint256 p) external view returns (bool[] memory out) {
        address[] storage o = _order[id];
        out = new bool[](o.length);
        for (uint256 i; i < o.length; ++i) out[i] = paid[id][p][o[i]];
    }
}
