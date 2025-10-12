const nearAPI = require('near-api-js');

// Generate 8 keypairs for maximum parallelism
console.log('Generating 8 keypairs for access keys...\n');

for (let i = 1; i <= 8; i++) {
  const keyPair = nearAPI.utils.KeyPair.fromRandom('ed25519');
  console.log(`\n=== ACCESS KEY ${i} ===`);
  console.log(`Public Key: ${keyPair.getPublicKey().toString()}`);
  console.log(`Private Key: ${keyPair.toString()}`);
}

console.log('\n\nNext steps:');
console.log('1. Add these access keys to clauder.testnet using:');
console.log('   near add-key clauder.testnet <PUBLIC_KEY>');
console.log('2. Update .env.production with the private keys');
