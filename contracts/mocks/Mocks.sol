// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

contract MockQUSDC is ERC20 {
    constructor() ERC20("QUSDC", "QUSDC") {}
    function decimals() public pure override returns (uint8) { return 6; }
    function mint(address to, uint256 amt) external { _mint(to, amt); }
}

/// Mimics a QIE ID record store. `reverts` mimics the paid store, which reverts on unknown names.
contract MockNameStore {
    mapping(bytes32 => address) public rec;
    bool public reverts;
    constructor(bool reverts_) { reverts = reverts_; }
    function set(string calldata name, address a) external { rec[keccak256(bytes(name))] = a; }
    function resolveCurrency(string calldata domain, string calldata) external view returns (address a) {
        a = rec[keccak256(bytes(domain))];
        if (a == address(0) && reverts) revert("Metadata:domain expired");
    }
}
