const net = require('net');
const http = require('http');
const https = require('https');

const ports = [47989, 47990, 47984, 443];

async function checkPort(port) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    const onError = () => {
      socket.destroy();
      resolve(false);
    };
    socket.setTimeout(1000);
    socket.once('error', onError);
    socket.once('timeout', onError);
    socket.connect(port, 'localhost', () => {
      socket.end();
      resolve(true);
    });
  });
}

async function run() {
  console.log('--- Port Check ---');
  for (const port of ports) {
    const open = await checkPort(port);
    console.log(`Port ${port}: ${open ? 'OPEN' : 'CLOSED'}`);
  }
}

run();
