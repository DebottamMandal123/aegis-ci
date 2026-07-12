# Aegis sandbox

Build the pinned local execution image with:

```sh
docker build --pull -t aegis-sandbox:node24 sandbox
```

Repository code runs as UID/GID `10001`, without capabilities, host credentials, the Docker
socket, or network access during checks. Dependency bootstrap is a separate secret-free run.
The Node 24 base is pinned by digest and should be updated deliberately with the full smoke suite.

Run the isolation verifier directly with:

```sh
docker run --rm --init --network none --cap-drop=ALL --security-opt=no-new-privileges \
  --pids-limit 64 --cpus 1 --memory 256m --read-only \
  --tmpfs /tmp:rw,noexec,nosuid,size=64m aegis-sandbox:node24 \
  /bin/sh /usr/local/bin/aegis-verify-runtime
```
