# Tailscale setup

Open Archivist has no login, so the network is the access control. Run the server on a
[Tailscale](https://tailscale.com/) network (tailnet) shared only with the people who should be
able to scan.

## Server

1. [Install Tailscale](https://tailscale.com/download) on the Docker host and run
   `sudo tailscale up`.
2. Note the host's name, `<machine-name>.<tailnet-name>.ts.net`, from `tailscale status` or the
   [admin console](https://login.tailscale.com/admin/machines). This needs
   [MagicDNS](https://tailscale.com/kb/1081/magicdns), which is on by default.
3. In the admin console, open **DNS** and enable
   [HTTPS certificates](https://tailscale.com/kb/1153/enabling-https).
4. From the repository root, issue a certificate into `./certs`, which the `caddy` service mounts.
   The directory is gitignored because it holds a private key.

   ```sh
   mkdir -p certs
   sudo tailscale cert --cert-file certs/tls.crt --key-file certs/tls.key \
     <machine-name>.<tailnet-name>.ts.net
   ```

5. Set `TAILSCALE_HOSTNAME` in `.env` to exactly the same name, then `docker compose up -d --build`.

Caddy uses this certificate instead of its own automatic ACME flow, because there is no public DNS
record for Let's Encrypt to validate. Phones trust it without any extra setup.

**Renewal:** the certificate lasts about 90 days and nothing here renews it. Run the
`tailscale cert` command again (by hand, or from a cron job or systemd timer), then
`docker compose restart caddy`.

## Phones

1. Install Tailscale ([iOS](https://apps.apple.com/app/tailscale/id1470499037),
   [Android](https://play.google.com/store/apps/details?id=com.tailscale.ipn)) and join the same
   tailnet.
2. Open `https://<machine-name>.<tailnet-name>.ts.net/health` in the browser. It should show
   `{"status":"ok"}`. Check this on mobile data too, not only on your home Wi-Fi.
3. Build the app with `EXPO_PUBLIC_API_BASE_URL` set to
   `https://<machine-name>.<tailnet-name>.ts.net` (see the README).

## Exposure

Caddy publishes ports 80 and 443 on **all** of the host's interfaces, so other devices on the same
LAN (or the internet, if the host is directly exposed) can reach it, not only the tailnet. To
restrict it, firewall those ports, or bind them to the host's tailnet IP in `docker-compose.yml`
(for example `"100.x.y.z:443:443"`). The API's own port 8000 is bound to `127.0.0.1`.

Do not use `tailscale funnel`. It publishes the server to the whole internet, and with no login
anyone who finds it can read and change every collection.
