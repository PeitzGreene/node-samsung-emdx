#!/usr/bin/env node
// A display's sleep mode, as Samsung's app sets it under Power → Sleep mode.
// With only --host it reads the settings and prints the raw bytes, changing
// nothing. With --set it first writes what Samsung's app writes for that
// choice, then reads them back:
//
//   node tools/sleep-mode.mjs --host 192.168.1.37
//   node tools/sleep-mode.mjs --host 192.168.1.37 --set standby   (or off, deep)
//
// It asks for the display's PIN (or takes EMDX_PIN from the environment). The
// display has to be awake: in deep sleep or network standby, wake it first
// (its button, or the web app's Wake).
import { parseArgs } from 'node:util';
import readline from 'node:readline';

import { Device } from '../lib/index.mjs';

// What Samsung's app writes for each sleep mode (docs/MDC-COMMANDS.md). After
// network standby or deep sleep it always puts the sleep timer to 81 08, the
// display's default. Off is what a display set to Off there reads back.
const MODES = {
  standby: [[0xB5, [0x01]], [0xC6, [0x81, 0x08]]],
  deep: [[0xB5, [0x00]], [0xC6, [0x81, 0x08]]],
  off: [[0xB5, [0x01]], [0xC6, [0x81, 0x00]], [0xC7, [0x53, 0x01, 0x00]]],
};

const { values: args } = parseArgs({ options: { host: { type: 'string' }, set: { type: 'string' } } });
if (!args.host || (args.set && !MODES[args.set])) {
  console.error('Usage: node tools/sleep-mode.mjs --host <display IP> [--set off|standby|deep]');
  process.exit(1);
}

// Typed without echo, so it isn't left on screen or in the shell's history
function askPin() {
  if (process.env.EMDX_PIN) return Promise.resolve(process.env.EMDX_PIN);
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => { if (s.includes('PIN')) process.stdout.write(s); };
    rl.question("Display's PIN: ", (pin) => { rl.close(); process.stdout.write('\n'); resolve(pin.trim()); });
  });
}

const hex = (bytes) => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join(' ');

// What each read is, and what's already known about its answer
const READS = [
  { name: 'Sleep mode (network standby)', command: 0xB5, data: [], known: '00 deep sleep, 01 network standby' },
  { name: 'Sleep timer', command: 0xC6, data: [0x81], known: '81 f0 00 MM = MM minutes; 81 06 = 5 minutes; 81 08 = written after every sleep mode change' },
  { name: 'Sleep when content finishes', command: 0xC7, data: [0x53], known: '53 01 01 on, 53 01 00 off' },
  { name: 'Low-power Wi-Fi (unexplored)', command: 0xD2, data: [0xB0], known: 'not known' },
];

// The display takes one connection at a time, so while Samsung's app or this
// project's web app has it, a new one just waits. Keep trying for a while.
const pin = await askPin();
let device;
for (let attempt = 1; ; attempt++) {
  device = new Device({ host: args.host, pin });
  try {
    await device.connect({ timeout: 8_000 });
    break;
  } catch (err) {
    if (/Authentication Failed/.test(err.message)) {
      console.error(`${args.host} turned down that PIN.`);
      process.exit(1);
    }
    if (attempt === 4) {
      console.error(`Couldn't connect to ${args.host}: ${err.message}.`);
      console.error('It takes one connection at a time: close Samsung\'s app (swipe it away) and try again. If the web app is running, it checks each display every minute, so a retry usually gets in.');
      process.exit(1);
    }
    console.log(`Busy or not answering (${err.message}); trying again…`);
    await new Promise(res => setTimeout(res, 2_000));
  }
}
if (args.set) {
  for (const [command, data] of MODES[args.set]) {
    try { await device.sendCommand({ commandId: command, data, timeout: 5_000 }); }
    catch (err) {
      console.error(`The display didn't take 0x${command.toString(16).toUpperCase()} ${hex(data)}: ${err.message}. Nothing after it was written.`);
      await device.disconnect().catch(() => {});
      process.exit(1);
    }
    await new Promise(res => setTimeout(res, 300));
  }
  console.log(`Sleep mode set to ${args.set}. It reads back:`);
}
for (const r of READS) {
  let answer;
  try { answer = hex(await device.sendCommand({ commandId: r.command, data: r.data, timeout: 5_000 })); }
  catch (err) { answer = err.message === 'NAK' ? 'refused (NAK)' : `no answer (${err.message})`; }
  console.log(`${r.name.padEnd(30)} 0x${r.command.toString(16).toUpperCase()} ${hex(r.data).padEnd(3)} → ${answer}`);
  console.log(`${''.padEnd(30)} known: ${r.known}`);
  await new Promise(res => setTimeout(res, 300));
}
await device.disconnect().catch(() => {});
