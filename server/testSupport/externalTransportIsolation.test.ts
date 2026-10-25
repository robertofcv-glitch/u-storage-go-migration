import test from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import https from "node:https";

test("isolated preload rejects fetch, SDK HTTP and raw outbound transports before connection", async () => {
  for (const host of ["maps.googleapis.com", "api.trytoku.com", "gmail.googleapis.com", "api.twilio.com"]) {
    assert.throws(() => fetch(`https://${host}/synthetic-never-sent`), /External network requests are disabled/);
    const socket = new net.Socket();
    try {
      assert.throws(() => socket.connect({ host, port: 443 }), /External socket connections are disabled/);
    } finally { socket.destroy(); }
    await assert.rejects(new Promise((resolve, reject) => {
      try {
        const request = https.get(`https://${host}/synthetic-never-sent`, resolve);
        request.once("error", reject);
      } catch (error) { reject(error); }
    }), /External socket connections are disabled/);
  }
});
