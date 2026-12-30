# 304 card table

The Sri Lankan card game 304 in the browser. Four people online, with the computer
playing any empty seat.

## Try it without setting anything up

Open `dist/304-solo.html` in a browser. It is you against the computer, with no
server needed. It cannot do online rooms.

## Put it online (free, no coding)

You need a free GitHub account and a free Render account.

1. On github.com choose **New repository**, name it `game-304`, and create it.
2. Click **uploading an existing file**. Unzip the download, open the `304` folder,
   drag everything inside it (including the `public` and `test` folders) onto the
   page, and click **Commit changes**.
3. On render.com sign in with GitHub, then choose **New > Web Service** and pick
   `game-304`.
4. Set **Language** to Node, **Build Command** to `npm install`, **Start Command**
   to `npm start`, and **Instance Type** to Free.
5. Click **Deploy**. After a few minutes you get an address ending in `onrender.com`.

On the free plan the server sleeps after 15 minutes without use and takes about a
minute to wake. Rooms are kept in memory, so a restart ends the games in progress.

## Play with friends

1. Open your address, type your name, and tap **Create a room for friends**.
2. Send the invite link (WhatsApp works well).
3. Choose seats. Partners sit opposite each other.
4. Tap **Start the game**. Empty seats are played by the computer.

If someone drops, the computer takes over after 15 seconds. Opening the invite
link again on the same phone gives them their seat back. A player who does not
move for 90 seconds has that one turn played for them.

## Run it on your own computer

Install Node.js 18 or newer, then in this folder:

    npm install
    npm start

Open http://localhost:3000. Phones on the same Wi-Fi can use your computer's IP
address, for example http://192.168.1.5:3000.

## Rules used

Based on https://www.pagat.com/jass/304.html, with these choices:

- Bids are in tens only. Each side starts with 11 tokens.
- Spoilt trumps (defenders hold no trump) is detected automatically.
- Caps is checked by the game: the call is right if your side can force every
  remaining trick. There is no penalty for calling late or not calling.
- The cards are fully shuffled every hand.
- External Caps, Half Court and six-player games are not included.

To change a house rule, edit `public/engine.js`. Run `npm test` afterwards.

## Files

| File | What it does |
| --- | --- |
| `server.js` | Web server and online rooms |
| `public/engine.js` | The rules |
| `public/ai.js` | Computer players. They see only their own cards |
| `public/table.js` | Turns, timing and computer seats |
| `public/ui.js`, `style.css` | The screens |
| `build-solo.js` | Rebuilds the single-file version |
