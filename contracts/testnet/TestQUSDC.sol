// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @notice Testnet-only stand-in for QUSDC (6 decimals). Anyone can take 100 per call from the faucet.
contract TestQUSDC is ERC20 {
    uint256 public constant DRIP = 100e6;
    constructor() ERC20("Test QUSDC", "tQUSDC") {}
    function decimals() public pure override returns (uint8) { return 6; }
    function faucet() external { _mint(msg.sender, DRIP); }
}
