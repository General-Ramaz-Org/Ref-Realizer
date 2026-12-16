# Ref Revitalizer

The AI film room for high school basketball refs. Created by Noah H and Emanuel K.

- **Make the call**: record, upload (several at once) or paste a clip. The AI finds the play in long clips and calls it: **Defensive foul**, **Offensive foul**, **Travel**, **Shouldn't be a foul** or **Good no-call**, under NFHS rules.
- **Refs**: each ref adds their name and gets a folder. Inside it is their schedule of games, and inside each game are the calls saved from it, each with a frame-by-frame replay.
- **Intramural Review System**: a replay booth page for the lunch league, with team names and one challenge each.
- **Training mode**: grade the AI's calls, and it uses your corrections as lessons.

The site runs on **DigitalOcean App Platform**. You need four accounts:

| Account | What it does | Cost |
| --- | --- | --- |
| **GitHub** | Holds the code | Free |
| **DigitalOcean** | Runs the website | Paid monthly plan. See https://www.digitalocean.com/pricing/app-platform |
| **OpenRouter** | The AI that makes the calls | Pay per clip from credits you add. Each model's price is listed at https://openrouter.ai/models |
| **Upstash** | Stores refs, games, calls and training | Free plan is enough |

---

## 1. Put the code on GitHub
The code is already in this repo. The website lives in the `ref-revitalizer-all/website` folder. You'll point DigitalOcean at that folder in step 2.

## 2. Create the app on DigitalOcean
1. Sign in at https://cloud.digitalocean.com and click **Create → App Platform**.
2. Choose **GitHub** as the source. Allow DigitalOcean to access the repo, then pick it and the `main` branch.
3. Set **Source Directory** to `ref-revitalizer-all/website`.
4. Leave **Autodeploy** on. Every push to `main` will then update the live site.
5. DigitalOcean should find a **Node.js web service**. Check that these settings match:
   - **Build Command**: leave it empty (there's nothing to build)
   - **Run Command**: `npm start`
   - **HTTP Port**: `8080`
6. Pick the smallest size plan. Don't click **Create App** yet: add the settings in steps 3 to 5 first. You can also add them later under **Settings → App-Level Environment Variables**.

## 3. Add the AI key
1. Go to https://openrouter.ai, sign up, and add some credits under **Credits**.
2. Go to **Keys → Create Key** and copy the key. It starts with `sk-or-`. You can give the key a credit limit so it can't spend more than you allow.
3. In DigitalOcean, add an environment variable:
   - Key `OPENROUTER_API_KEY`, Value: your key. **Tick Encrypt.**

## 4. Turn on storage (free)
1. Go to https://console.upstash.com and create a **Redis** database on the free plan. Pick the region closest to your DigitalOcean app.
2. Open the database and find the **REST API** section. Copy the URL and the token.
3. In DigitalOcean, add two environment variables:
   - Key `UPSTASH_REDIS_REST_URL`, Value: the REST URL
   - Key `UPSTASH_REDIS_REST_TOKEN`, Value: the REST token. **Tick Encrypt.**

## 5. Set a coach code (recommended)
The coach code stops other signed-in people from deleting refs, games and calls, or changing the training. Add:
- Key `COACH_CODE`, Value: any password you like. **Tick Encrypt.**

The first time someone deletes something or saves training, the site asks for this code and remembers it on that device.

## 6. Accounts (already set up)
Visitors must create an account and sign in before they can use the site. This keeps strangers from spending your AI credits. Accounts are handled by a shared accounts service (https://fastapi-template-app-entxr.ondigitalocean.app/docs) under the app name **ref-realizer**. You don't need to add anything for this.

- **Create an account:** email and password. The service emails a code, and the person enters it to confirm their email.
- **Sign in / Sign out:** the sign-in lasts 7 days on that device.
- **Forgot password:** the service emails a reset code.

Optional settings, only if the service moves or you use a different app name:
- `AUTH_API_URL`: the accounts service address
- `AUTH_APP_NAME`: the app name (default `ref-realizer`)

## 7. Launch
Click **Create App** (or **Save**, if you added the settings later, and let it redeploy). When the deploy finishes, DigitalOcean gives you a link like `ref-revitalizer-xxxxx.ondigitalocean.app`. Open it, create an account, and try a clip.

### Optional
- **Your own web address:** go to **Settings → Domains** and add a domain you own, like `refrevitalizer.com`.
- **Different AI model:** add `OPENROUTER_MODEL` with any model ID from https://openrouter.ai/models that accepts images. The default is `anthropic/claude-sonnet-5.5`. For example, `anthropic/claude-opus-5.5` is stronger and costs more per clip, and `google/gemini-3.8-flash` is cheaper.

---

## Running it on your own computer
1. Install Node.js 20.6 or newer from https://nodejs.org.
2. In this folder, copy `.env.example` to `.env` and fill in your keys. `.env` is git-ignored, so your keys stay off GitHub.
3. Run:
   ```sh
   node --env-file=.env server.js
   ```
   Then open http://localhost:8080.

**Never put keys in the code or in `public/`.** Everything in `public/` is sent to every visitor's browser.

---

## How it works
- `server.js` is the web server. It serves `public/`, sends `/auth/...` to `lib/auth.js`, and passes `/api/...` requests to the files in `api/` (only for signed-in people). It has no dependencies, so there's nothing to install.
- `lib/auth.js` handles accounts. It talks to the accounts service for the browser and keeps the sign-in in a secure cookie.
- `public/index.html` is the whole website. The video stays on the person's phone. The page takes 12 still frames from the clip and sends only those.
- `api/call.js` sends the frames and your training lessons to the AI, then returns the call. Your API key stays on the server and never reaches visitors.
- `api/training.js` saves, lists and deletes graded clips.
- `api/data.js` handles the ref folders: refs, their games, and the saved calls with replay frames.
- `lib/store.js` handles storage, and `lib/seed-training.js` holds your first 4 examples.

**Heads up:** anyone can create an account, and each call uses your AI credits. To limit spending, set a credit limit on your key in OpenRouter under **Keys**.
