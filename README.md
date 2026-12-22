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

`compose.yaml` runs the site next to a Cloudflare Tunnel. The tunnel connects out
to Cloudflare, so no web ports need opening on the server, and Cloudflare
provides HTTPS, which browsers require before they share a location.

You need a domain that uses Cloudflare, and a server you can reach over SSH. These
steps were used on Ubuntu 24.04 with 1 GB of memory. Replace `metro.example.com`
with your own address.

### 1. Prepare the server

    sudo apt-get update
    sudo apt-get install docker.io docker-compose-v2 docker-buildx
    git clone https://github.com/isatriani/syd-metro.git
    cd syd-metro
    cp .env.example .env
    chmod 600 .env

### 2. Create the tunnel in Cloudflare

1. In the [Cloudflare dashboard](https://dash.cloudflare.com/?to=/:account/tunnels),
   open **Networking > Tunnels** and select **Create Tunnel**.
2. Name it, for example `syd-metro`, and select **Create Tunnel**.
3. Copy only the token from the command it shows. Don't run the command, because
   `compose.yaml` already runs the tunnel.

Treat the token like a password: anyone who has it can run your tunnel.

### 3. Add the secrets and start

Open `.env` on the server with `nano .env` and fill in both values:

- `TFNSW_API_KEY`: the Transport for NSW key on its own, without the word "apikey".
- `TUNNEL_TOKEN`: the Cloudflare token on its own.

Then start both containers:

    sudo docker compose up -d --build

The tunnel should now show as **Healthy** in Cloudflare.

### 4. Give it a public address

1. Select the tunnel in Cloudflare, then under **Routes** choose
   **Add route > Published application**.
2. For `metro.example.com`, enter `metro` as the subdomain and pick `example.com`
   as the domain.
3. Set the **Service URL** to `http://web:3000`. `web` is the site's name in
   `compose.yaml`, so `localhost` won't work here.
4. Select **Add route**. Cloudflare creates the DNS record itself.

If the address isn't found straight away, your network may still remember that it
didn't exist. Wait up to 30 minutes, or try another network.

### Updating and checking

Run these in the `syd-metro` folder on the server:

    git pull && sudo docker compose up -d --build    # put the latest version live
    sudo docker compose ps                           # see if both are running
    sudo docker compose logs --tail 50               # read recent messages

Both containers start again by themselves after a reboot. To refresh the Node and
tunnel images, about once a month:

    sudo docker compose build --pull
    sudo docker compose pull tunnel
    sudo docker compose up -d

- Don't add `ports:` to `compose.yaml`. The tunnel doesn't need it, and ports
  published by Docker can bypass the server's firewall.
- Run one copy only: the request limit is counted inside the process.

## How it works

- The browser works out the nearest stations. The location never leaves it.
- The server asks the Trip Planner API for trains (`departure_mon`) and notices
  (`add_info`), and looks up each station's stop ID once (`stop_finder`).
- Trains are cached for 30 seconds and notices for 2 minutes, to stay inside the
  free plan (5 requests a second, 60,000 a day).
- If Transport for NSW stops responding, the last times are shown for up to
  5 minutes with a warning, and then removed.

Run the tests with `npm test`.
