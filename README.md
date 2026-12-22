# Metro near me

Shows the next Sydney Metro trains at the stations nearest to you, with delays,
cancellations, disruptions and planned work from Transport for NSW. Unofficial.

Needs Node 20.12 or newer. There is nothing to install.

## Look around with made-up data

    npm run demo

Then open http://localhost:3000.

## Turn on live times

1. Register at https://opendata.transport.nsw.gov.au and activate the account.
2. Add an application there, include the **Trip Planner APIs**, and copy its API key.
3. Copy `.env.example` to `.env` and paste the key after `TFNSW_API_KEY=`.
4. Run `npm start`.

The key stays on the server and is never sent to the browser. Don't commit `.env`.

## Putting it on a server

Replace `metro.example.com` below with your own address.

`compose.yaml` runs the site next to a Cloudflare Tunnel. The tunnel connects out
to Cloudflare, so no web ports need opening on the server, and Cloudflare
provides HTTPS, which browsers require before they share a location.

1. Install Docker with the Compose plugin on the server.
2. In the Cloudflare dashboard, open Networking > Tunnels and select Create Tunnel.
   Copy only the token (the long string after `--token`) from the command it shows.
3. Open the tunnel, choose Routes > Add route > Published application, and set the
   hostname to `metro.example.com` and the service URL to `http://web:3000`.
4. On the server, run `git clone https://github.com/isatriani/syd-metro`, copy `.env.example` to `.env`, and fill in
   `TFNSW_API_KEY` and `TUNNEL_TOKEN`.
5. Run `docker compose up -d --build`.

To update later: `git pull && docker compose up -d --build`.

Run one copy only: the request limit is counted inside the process.

## How it works

- The browser works out the nearest stations. The location never leaves it.
- The server asks the Trip Planner API for trains (`departure_mon`) and notices
  (`add_info`), and looks up each station's stop ID once (`stop_finder`).
- Trains are cached for 30 seconds and notices for 2 minutes, to stay inside the
  free plan (5 requests a second, 60,000 a day).
- If Transport for NSW stops responding, the last times are shown for up to
  5 minutes with a warning, and then removed.

Run the tests with `npm test`.
