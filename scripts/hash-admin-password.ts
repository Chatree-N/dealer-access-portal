import readline from 'node:readline';
import { hashPassword } from '../src/server/auth/scrypt';

async function main() {
  const isTTY = Boolean(process.stdin.isTTY);
  let password = '';

  if (isTTY) {
    process.stdout.write('Enter admin password: ');
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding('utf-8');

    await new Promise<void>((resolve) => {
      const onData = (chunk: string) => {
        for (const char of chunk) {
          if (char === '\r' || char === '\n') {
            process.stdin.setRawMode(false);
            process.stdin.pause();
            process.stdout.write('\n');
            process.stdin.removeListener('data', onData);
            resolve();
            return;
          }
          if (char === '\u0003') {
            process.stdin.setRawMode(false);
            process.stdin.pause();
            process.stdout.write('\n');
            process.exit(1);
          }
          if (char === '\b' || char === '\x7f') {
            password = password.slice(0, -1);
          } else {
            password += char;
          }
        }
      };
      process.stdin.on('data', onData);
    });
  } else {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
      terminal: false,
    });
    for await (const line of rl) {
      password = line.trim();
      break;
    }
  }

  if (!password) {
    console.error('Error: Password cannot be empty.');
    process.exit(1);
  }

  const hash = await hashPassword(password);
  console.log(hash);
}

main().catch((err) => {
  console.error('Failed to hash password:', err);
  process.exit(1);
});
