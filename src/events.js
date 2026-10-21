'use strict';

/**
 * Server-Sent Events hub.
 *
 * Every device on the LAN keeps a single EventSource open. When a note
 * changes on one device, the server pushes a small event to all other
 * devices so they can refresh. This is what makes it feel like a shared
 * Google Keep rather than a single-user page.
 */
const clients = new Set();

function addClient(res) {
  clients.add(res);
  res.on('close', () => clients.delete(res));
}

function removeClient(res) {
  clients.delete(res);
}

function broadcast(event, payload = {}) {
  const data = JSON.stringify(payload);
  for (const res of clients) {
    try {
      res.write(`event: ${event}\n`);
      res.write(`data: ${data}\n\n`);
    } catch {
      clients.delete(res);
    }
  }
}

function clientCount() {
  return clients.size;
}

module.exports = { addClient, removeClient, broadcast, clientCount };
