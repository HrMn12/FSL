"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const { certPinFromPem } = require("../protocol");

function listLanAddresses() {
  const addresses = [];
  const ifaces = os.networkInterfaces();
  for (const entries of Object.values(ifaces)) {
    for (const entry of entries || []) {
      if (entry.family === "IPv4" && !entry.internal) {
        addresses.push(entry.address);
      }
    }
  }
  return addresses;
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
}

function generateCertificate(dataDir) {
  ensureDir(dataDir);
  const keyPath = path.join(dataDir, "signaling-key.pem");
  const certPath = path.join(dataDir, "signaling-cert.pem");
  const lan = listLanAddresses();
  const sans = ["DNS:localhost", "DNS:finedesk.local", "IP:127.0.0.1", ...lan.map((ip) => `IP:${ip}`)];
  const confPath = path.join(dataDir, "openssl.cnf");
  const conf = `
[req]
distinguished_name = dn
x509_extensions = v3
prompt = no
[dn]
CN = FineDesk Signaling
O = FineDesk
[v3]
basicConstraints = CA:FALSE
keyUsage = digitalSignature, keyEncipherment
extendedKeyUsage = serverAuth
subjectAltName = ${sans.join(",")}
`;
  fs.writeFileSync(confPath, conf, { mode: 0o600 });
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-sha256",
      "-days",
      "825",
      "-nodes",
      "-keyout",
      keyPath,
      "-out",
      certPath,
      "-config",
      confPath,
    ],
    { stdio: ["ignore", "ignore", "pipe"] }
  );
  fs.chmodSync(keyPath, 0o600);
  fs.chmodSync(certPath, 0o644);
  const certPem = fs.readFileSync(certPath, "utf8");
  const keyPem = fs.readFileSync(keyPath, "utf8");
  return {
    keyPem,
    certPem,
    pin: certPinFromPem(certPem),
    lanAddresses: lan,
  };
}

function loadCertificate(dataDir) {
  const keyPath = path.join(dataDir, "signaling-key.pem");
  const certPath = path.join(dataDir, "signaling-cert.pem");
  if (!fs.existsSync(keyPath) || !fs.existsSync(certPath)) {
    return generateCertificate(dataDir);
  }
  const certPem = fs.readFileSync(certPath, "utf8");
  const keyPem = fs.readFileSync(keyPath, "utf8");
  const lan = listLanAddresses();
  const confPath = path.join(dataDir, "openssl.cnf");
  const conf = fs.existsSync(confPath) ? fs.readFileSync(confPath, "utf8") : "";
  const missingLan = lan.some((ip) => !conf.includes(`IP:${ip}`));
  if (missingLan) {
    return generateCertificate(dataDir);
  }
  return {
    keyPem,
    certPem,
    pin: certPinFromPem(certPem),
    lanAddresses: lan,
  };
}

module.exports = {
  listLanAddresses,
  loadCertificate,
  generateCertificate,
};
