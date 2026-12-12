# Shrinking Planet Brawl: put your game online

This folder is the whole game: the game itself (`public/`) and the online server (`server.js`) that runs the multiplayer rooms and the leaderboard.
When the server is online, anyone who opens its address can play against real people. No coding needed, just follow the steps.

## What's inside

| File | What it is |
| --- | --- |
| `public/index.html` | The game (menus, graphics, controls) |
| `public/core.js` | The game rules. The server and the browser both use it |
| `public/config.js` | One line where you put your server address (for CrazyGames) |
| `public/vendor/` | Three.js 3D engine and glow effect |
| `server.js` | The online server: rooms, bots, leaderboard |
| `package.json` | Tells the host what to install and how to start |

## Step 1: Make a free GitHub account and upload the game

1. Go to **github.com** and sign up (free).
2. Click the **+** (top right) → **New repository**.
3. Name it `shrinking-planet-brawl`, keep it **Public**, click **Create repository**.
4. On the new page click **uploading an existing file**.
5. Unzip the game zip on your computer. Open the folder and drag **everything inside it** (the `public` folder, `server.js`, `package.json`, `README.md`) into the GitHub page.
6. Click **Commit changes**.

## Step 2: Make a free Render account and start the server

1. Go to **render.com** and click **Get Started**. Sign up with your GitHub account (easiest).
2. Click **New +** → **Web Service**.
3. Pick your `shrinking-planet-brawl` repository (click **Connect**).
4. Fill in:
   - **Name:** `shrinking-planet-brawl` (this becomes your address)
   - **Language / Runtime:** Node
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Instance Type:** Free
5. Click **Create Web Service** and wait 2–4 minutes until it says **Live**.
6. Your game is now at an address like `https://shrinking-planet-brawl.onrender.com`. Open it, press **PLAY ONLINE**, and send the link to a friend to test together.

## Things to know about the free plan

- **It sleeps.** If nobody plays for 15 minutes, the free server goes to sleep. The next player waits about a minute while it wakes up (the game shows a "waking up" message). Render's paid plan ($7/month) never sleeps. Switch to it when real players start coming.
- **The leaderboard resets when the server sleeps or restarts** unless you add a free database (Step 3). Do Step 3 before you launch.

## Step 3 (recommended): Keep the leaderboard forever with a free database

1. Go to **upstash.com**, sign up free, click **Create Database** (type: Redis, any region near your Render region, free plan).
2. Open the database, find the **REST API** section, copy **UPSTASH_REDIS_REST_URL** and **UPSTASH_REDIS_REST_TOKEN**.
3. In Render, open your web service → **Environment** → **Add Environment Variable**, add both with exactly those names and the values you copied → **Save**. Render restarts the server, and the leaderboard is now saved permanently.

## Step 4: For CrazyGames

CrazyGames hosts the game files; your Render server still runs the online part.

1. Open `public/config.js` and put your address in it, for example:
   `window.SPB_SERVER = 'https://shrinking-planet-brawl.onrender.com';`
2. Zip the **contents** of the `public` folder (so `index.html` is at the top of the zip) and upload that zip on the CrazyGames developer portal.
3. Ask Claude to add the CrazyGames SDK (ads, usernames, invite links) before you submit for Full Launch.

## Changing the game later

Edit a file on GitHub (click it → pencil icon → **Commit changes**). Render sees the change and updates the server by itself within a few minutes.

## Run it on your own computer (optional)

Install Node.js 18 or newer, open a terminal in this folder, then:

```
npm install
npm start
```

Open `http://localhost:3000` in two browser windows to play against yourself.
