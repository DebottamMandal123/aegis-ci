#!/bin/sh
set -eu

test "$(id -u)" = "10001"
if touch /blocked 2>/dev/null; then
  echo "read-only root check failed" >&2
  exit 1
fi
touch /tmp/allowed
awk '/CapEff/ { exit ($2 == "0000000000000000" ? 0 : 1) }' /proc/self/status
awk '/NoNewPrivs/ { exit ($2 == "1" ? 0 : 1) }' /proc/self/status
node -e "const dns=require('node:dns'); const timer=setTimeout(()=>process.exit(0),3000); dns.lookup('example.com',error=>{clearTimeout(timer);process.exit(error?0:1)})"
echo "Aegis sandbox isolation verified"
