// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @notice Testnet-only stand-in for QIE ID (QIE ID is not deployed on testnet). Same lookup interface as
///         QIE ID's record stores, so Round resolves names here exactly as it does on mainnet.
contract TestNames {
    mapping(bytes32 => address) public owner;
    mapping(address => string) public nameOf;
    event Claimed(string name, address indexed who);

    function claim(string calldata name) external {
        bytes32 k = keccak256(bytes(name));
        require(bytes(name).length > 4, "name too short");
        require(owner[k] == address(0) || owner[k] == msg.sender, "name taken");
        string memory old = nameOf[msg.sender];
        if (bytes(old).length > 0) delete owner[keccak256(bytes(old))];
        owner[k] = msg.sender;
        nameOf[msg.sender] = name;
        emit Claimed(name, msg.sender);
    }

    function resolveCurrency(string calldata domain, string calldata) external view returns (address) {
        return owner[keccak256(bytes(domain))];
    }
}
