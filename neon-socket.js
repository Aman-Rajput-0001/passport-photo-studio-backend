"use strict";
const dns = require("node:dns");
const net = require("node:net");

// Opt-in for machines whose DNS cannot resolve the Neon hostname. Only
// the public DNS name is sent. pg still verifies TLS against that name.
function lookup(host, options, done) {
  dns.lookup(host, options, (err, addresses, family) => {
    if (
      !err ||
      !["ENOTFOUND", "EAI_AGAIN"].includes(err.code) ||
      !host.endsWith(".neon.tech")
    ) {
      return done(err, addresses, family);
    }
    const url = new URL("https://dns.google/resolve");
    url.searchParams.set("name", host);
    url.searchParams.set("type", "A");
    fetch(url, { signal: AbortSignal.timeout(4500), redirect: "error" })
      .then(async (response) => {
        if (!response.ok) throw err;
        const data = await response.json();
        const records = (data.Answer || [])
          .filter((entry) => entry.type === 1 && net.isIPv4(entry.data))
          .map((entry) => ({ address: entry.data, family: 4 }));
        if (!records.length) throw err;
        return records;
      })
      .then(
        (records) =>
          options.all ? done(null, records) : done(null, records[0].address, 4),
        () => done(err),
      );
  });
}

class NeonSocket extends net.Socket {
  connect(port, host) {
    return super.connect({ port, host, lookup });
  }
}

module.exports = NeonSocket;
