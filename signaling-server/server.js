const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer, WebSocket } = require('ws');

const PORT = process.env.PORT || 8080;
const server = http.createServer((req, res) => {
  fs.readFile(path.join(__dirname, 'test-peer.html'), (err, page) => {
    res.writeHead(err ? 404 : 200, { 'Content-Type': 'text/html' });
    res.end(err ? 'test-peer.html not found' : page);
  });
});
const wss = new WebSocketServer({ server, maxPayload: 64 * 1024 });
const peers = new Map(); // peerId -> { ws, role, fileRootHash }

function send(ws, message) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
}

function fail(ws, reason) {
  send(ws, { event: 'ERROR', reason });
}

function register(ws, msg) {
  const { peerId, fileRootHash, role } = msg;
  if (typeof peerId !== 'string' || !peerId) return fail(ws, 'peerId required');
  if (!/^[0-9a-f]{64}$/i.test(fileRootHash)) return fail(ws, 'fileRootHash must be 64 hex characters');
  if (role !== 'SEEDER' && role !== 'LEECHER') return fail(ws, 'role must be SEEDER or LEECHER');
  if (ws.peerId) return fail(ws, 'already registered');
  if (peers.has(peerId)) return fail(ws, 'peerId already in use');

  const hash = fileRootHash.toLowerCase();
  ws.peerId = peerId;
  peers.set(peerId, { ws, role, fileRootHash: hash });

  const seeders = [...peers]
    .filter(([id, p]) => id !== peerId && p.role === 'SEEDER' && p.fileRootHash === hash)
    .map(([id]) => id);

  send(ws, { event: 'REGISTERED', peerId, seeders });
  console.log(`Registered ${role} ${peerId}`);
}

function relay(ws, msg) {
  if (!ws.peerId) return fail(ws, 'register first');
  const target = peers.get(msg.targetPeerId);
  if (!target) return fail(ws, 'target peer not found');
  // Overwrite senderPeerId so a peer cannot pretend to be someone else
  send(target.ws, { ...msg, senderPeerId: ws.peerId });
}

wss.on('connection', (ws) => {
  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return fail(ws, 'invalid JSON');
    }

    switch (msg?.event) {
      case 'REGISTER_PEER': return register(ws, msg);
      case 'SDP_SIGNAL':
      case 'ICE_SIGNAL': return relay(ws, msg);
      default: return fail(ws, 'unknown event');
    }
  });

  ws.on('close', () => {
    if (ws.peerId) {
      peers.delete(ws.peerId);
      console.log(`Disconnected ${ws.peerId}`);
    }
  });

  ws.on('error', (err) => console.error('Socket error:', err.message));
});

server.listen(PORT, () => console.log(`Signaling Server listening on http://localhost:${PORT}`));