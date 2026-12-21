# Patinaa

An NFT market on [Thru](https://thru.org). Pieces are listed in THRU or THRUSD, held by a per-piece listing account while on sale, and settled in one transaction: payment to the seller, a 2.5% fee to the treasury, the creator's earnings, and the piece to the buyer. Anyone can also make an escrowed offer on any piece, listed or not, and owners can put a piece up for a timed auction instead of a fixed price. Creators can sell new work through drops, which mint each piece to the collector who pays for it.

Runs on **betanet**. Live at [patinaa.xyz](https://patinaa.xyz); the source is at [github.com/MezonQuark47/patinaa](https://github.com/MezonQuark47/patinaa).

| | Address |
| --- | --- |
| Market program | `tag4KEg5EFpjiRDJ_QVCAu9EuY6scpvOHsUbxr-c8AkXCp` |
| Market config | `taNcMcFqNruuIKBHNS31w5S9jw0cxagrXBqWs0BiHrBJkU` |
| Offer vault | `taDLDhyBnT4kwa1XQbhuWRsgWKlgzOxgxDWwubvc2azlED` |
| NFT program (Thru core) | `taNFTjOaeDBSPHNf0LVRWAkF4raUFQgrz0EQIgJd60ENb5` |

## Layout

```
programs/market     C program for the Thru VM, plus its ABI
programs/abi/vendor ABIs of the core programs we call (nft, token, wallet, eoa)
app                 Next.js site: landing, market, piece pages, studio, profiles
app/src/chain       addresses, instruction encoders, account decoders, server reads
app/scripts         betanet scripts: e2e runs, demo seeding, config changes
```

## How a listing works

- `list` creates (or reuses) the listing account at `pda(market, nft)` and moves the NFT's ownership to it.
- `buy` checks the exact price and currency the buyer signed for, pays the seller and the treasury through the EOA, wallet or token program, then has the listing release the NFT to the buyer.
- `list` and `reprice` take an optional expiry slot. A lapsed listing cannot be bought; anyone may then `cancel` it, and the piece only ever goes back to the seller. Listings made before 3.0 have the shorter `listing_v1` layout and are widened to `listing_v2` the next time they are relisted or repriced.
- `cancel` and `reprice` are otherwise seller-only. The listing keeps the last buyer, last price and sale count.
- `set_collection` lets a collection's mint authority set a royalty (up to 10%) and an on-chain name. The profile lives at `pda(market, sha256("patina.collection" || mint))`; `buy` and `accept_offer` derive that address themselves, so the royalty cannot be skipped.
- `make_offer` moves the offer into the vault (THRU onto the vault account, THRUSD into its token account). `accept_offer` pays out of the vault and moves the piece, whether it sits in the seller's wallet or in its listing. `cancel_offer` refunds the buyer; anyone may sweep an expired offer, and the money still only goes back to the buyer.
- `make_collection_offer` is the same for any piece of a collection, for 1 to 50 pieces at a price each, all escrowed up front, at `pda(market, sha256("patina.coffer" || mint || buyer))`. Each `accept_collection_offer` sells one piece into it; `cancel_collection_offer` refunds what is left.

## Collections and profiles

- `set_info` lets a collection's mint authority publish a description, website, X handle and Discord invite at `pda(market, sha256("patina.info" || mint))`.
- `set_verified` is the config admin's. It marks a collection verified and records its name at that moment; the site shows the badge only while the name still matches, and `set_info` clears the mark if any link changes. `npm run verify -- <mint> [--off]` grants or removes it once a request on the Get verified page has been checked.
- `set_profile` stores a wallet's display name, bio, links and chosen profile picture (an NFT it holds) at `pda(market, sha256("patina.profile" || owner))`. Names are not unique, so the site always shows the address beside them.

## Drops and editions

- `set_drop` opens a drop at `pda(market, sha256("patina.drop" || mint))` and, in the same transaction, makes that account the collection's mint authority. Only the collection's authority can open one, and the collection needs an on-chain name first. The drop holds a price, an optional allowlist phase with its own price (`start_slot` to `public_slot`), an optional end slot, a supply cap (0 for an open edition, which must have an end), a per-wallet limit and a metadata URI in which every `{n}` becomes the piece's number in the collection. Without `{n}` every piece carries the same URI: an edition.
- `mint_drop` checks the phase, the price and currency the buyer signed for, the drop's `opened_slot` as the buyer saw it (every `set_drop` stamps a new one, so terms or artwork changed while the buyer signs fail the mint with `0x702C` instead of charging them for something else), the allowlist, the supply and the buyer's limit, pays the creator less the market fee, then has the drop account call the NFT program's `mint_to` for the collection's next piece, owned by the buyer. Per-wallet counts live at `pda(market, sha256("patina.minted" || mint || buyer))` and reset when a new drop opens.
- The terms can change with another `set_drop` until the first piece is minted, and are fixed after. Nobody can mint into the collection outside the drop while it runs, the creator included.
- `close_drop` hands the mint authority back to the creator. The creator may close at any time; anyone may once the drop has ended or sold out, and the keeper does so on its passes.
- `set_allowlist` writes the allowlist into `pda(market, sha256("patina.allow" || mint))` in chunks, up to 5,000 wallets. Buyers pass their position in the list, so the check is one comparison.
- While a drop holds the mint authority, `set_collection` and `set_info` accept the drop's creator instead; the call lists the drop account so the program can read who that is.

On the site, Create follows the flow creators know from OpenSea Studio: `/studio` offers "Create a collection" or "Launch a drop" and lists your collections, and each task has its own page with the artwork on the left, the details on the right and the main button pinned to the bottom:

- `/studio/collection`: name, creator earnings and description, created and saved in one signing session.
- `/studio/mint`: pick a collection, name, supply (up to 20 copies, numbered as an edition), and for an uploaded image a description and traits.
- `/studio/drop`: series or edition, limited supply or open edition, then the stages (an optional allowlist stage with its own price, length and wallets, then the public stage with price, start, length and per-wallet limit).
- `/studio/settings`: a collection's name, earnings, description and links, saved together.

Each shows its steps in a dialog while they run and ends on what to do next. Pieces that share a URI are numbered as an edition on their pages.

## Artwork and metadata

A piece's URI is one of:

- `patina:plate/<seed>?n=<name>&c=<collection>`: a generative plate, drawn from the seed the same way everywhere.
- A link to a metadata document in the usual NFT shape (`name`, `description`, `image`, `attributes`, plus `collection` for Patinaa), or straight to an image. `https://`, `ipfs://` (also the older `ipfs://ipfs/`) and `ar://` are read, and so are path or subdomain IPFS gateway links. Each IPFS file is asked of several gateways at once (`ipfs.io` alone turns most server requests away), and Arweave's redirects are followed, each hop checked like the first.
- `data:application/json,…`: the document itself, inline.

Create can also upload: with `PINATA_JWT` set, the artwork panel offers "Upload" first. The browser sends the image straight to Pinata on a signed address that lasts two minutes (so it never passes through a function, which Vercel caps at 4.5 MB), then `/api/upload` pins the piece's JSON pointing at it, and the NFT stores `ipfs://<cid>` of that JSON. Images up to 20 MB in PNG, JPEG, GIF, WebP or AVIF. A drop can sell an uploaded image as an edition; a series needs its own metadata per piece, which a URL with `{n}` gives.

To turn it on, create an API key in Pinata that may write files (`org:files:write`; an admin key works too) and set its JWT as `PINATA_JWT`. Optionally set `PINATA_GATEWAY` to the account's dedicated gateway domain (`<name>.mypinata.cloud`): the server then fetches uploaded files from it first, which serves them at once. The uploads route is rate limited per address.

Names written by a piece's creator are cut to 80 characters, wrap even without spaces, and stop after two lines in page titles; Patinaa's own forms ask for 40 (piece) and 48 (collection).

## Limits on betanet

There is no index to ask "what does this wallet hold" or "list this collection", so the site reads accounts one by one and keeps the reads bounded:

- **240 pieces per collection** (`PIECES_PER_COLLECTION` in `app/src/chain/network.ts`). Collection pages and wallets' holdings read a collection's first 240 pieces. Create stops minting into a collection at 240, and a drop's supply (an open edition included) is capped at the room the collection has left. A collection minted past 240 elsewhere says so on its page.
- **1,000 accounts per kind** for listings, offers, auctions, collection offers, drops and named collections.
- **A wallet's holdings** come from its recent history plus every collection the site knows (traded or named), and Create also asks about the collections the browser created. A piece in a collection the site has never seen, which the wallet has not touched in the last day or two, does not show.
- **History** is about 39 hours, as described under Known gaps.

An indexer with its own storage would lift all four.

## Auctions

- `create_auction` moves the piece into its auction account at `pda(market, sha256("patina.auction" || nft))`, with a reserve, a minimum raise (`step_bps`) and a length in slots (60 to 20,000,000).
- `bid` takes the new bid into the vault and, in the same transaction, refunds the bid it beats. The first bid must meet the reserve; each later one must clear the leader by the step, never less than 1% (auctions are created with at least that), and at least one raw unit. The leader cannot outbid themselves, so a lead can only be extended by someone paying more. A bid inside the last 400 slots (about a minute) pushes the close out to 400 slots from that bid.
- `settle_auction` is open to anyone once the close has passed. With a bid, the vault pays the seller, the fee and the royalty, and the piece goes to the winner; without one, the piece goes back to the seller.
- `cancel_auction` is the seller's, and only until the first bid.
- `withdraw_claim` pays out THRU the vault is holding for someone (see below).

Nobody other than the bidder, seller and creator should be able to stall an auction, so money leaving the vault for someone who is not signing never depends on one particular account of theirs:

- A THRUSD refund, payout or royalty may land on any THRUSD account the party owns. Closing the account a bid came from therefore cannot make the bidder impossible to outbid; whoever outbids or settles opens a fresh account for them if they have none (anyone can).
- THRU goes to the party's own account. If that account is gone or cannot take native transfers, it waits in the party's claim at `pda(market, sha256("patina.claim" || owner))` instead, and the owner's profile offers to withdraw it. An unpayable THRU royalty stays with the seller.
- A collection's mint authority can move or burn any piece it issued, including one in escrow. If the piece leaves an auction before settlement, settling refunds the winning bid in full; a listing whose piece is gone can still be withdrawn.

With `PATINA_KEEPER_KEY` (a hex private key) in `app/.env.local`, the running server closes finished drops and settles closed auctions that hold a bid every twenty seconds, ten at a time; `src/instrumentation.ts` starts the loop and the key only pays for the transactions (and for opening a THRUSD account when a party has none). Unsold auctions are left to their sellers, so a flood of empty auctions cannot run the keeper's costs up. `npm run settle` runs one pass by hand. On a host without a long-running process, call that pass from a scheduled job instead.

## Live updates and notices

Open tabs ask `/api/live` for the newest forty market events every 20 seconds while in view and every minute while behind other tabs, and hand out the ones they have not seen. Every tab asks the same address, so the CDN keeps one answer for 20 seconds and the function runs about once per window however many tabs are open. A tab stops asking once nobody has touched it for 15 minutes, in view or not, and starts again on the next click, key or scroll. Each piece the feed names is read once and kept for ten minutes, four at a time, so the node's request limit is left to the pages.

- The activity page slots new events in on top; piece, market and collection pages refresh when an event touches them, at most once a minute, and a page out of view waits until it is looked at again.
- The bell in the masthead turns events into notices for the connected wallet: its piece sold, a bid or an offer on its piece, being outbid, its offer accepted, an auction won, and news on watched pieces. Whether an event concerns the wallet is decided in the browser against the wallet's holdings as they stood before the event.
- Notices and the read marker are kept in the browser, per wallet. With desktop alerts allowed, a notice that lands while the tab is in the background (until it has gone 15 minutes untouched) shows as a system notification. Nothing is sent while no Patinaa tab is open.

## Security notes

What the program trusts:

- The upgrade key (the WSL CLI's default key) can replace the program, and with it every rule here, including those guarding escrowed pieces and money. The config admin (`app/.keys/admin`) can set the fee up to 10%, change the treasury and the dollar mint, and re-point the vault's THRUSD account (only to an account the vault owns). Both keys live on one machine; before real money they belong behind a multisig or hardware key, or the program should be frozen.
- Collection authorities can move, burn or rewrite any piece they issued, even while it is listed or at auction. The piece page says so; the program keeps that from locking anyone's money (above), but it cannot stop a creator taking back a piece. A creator can also change the royalty (up to 10%) while an auction runs.

What the site does about input it does not control:

- Piece metadata is fetched by the server only from public HTTPS hosts: no private, loopback or link-local addresses (checked after DNS, again on each of up to three redirects), 2 s timeout, 64 KB cap. Images are shown only from HTTPS, IPFS or Arweave; the share card inlines them through the same guard.
- Names from metadata are stripped of control and direction-override characters and quoted before they reach a wallet approval prompt.
- Every page is sent with `frame-ancestors 'none'` and `X-Frame-Options: DENY`, `nosniff` and a strict referrer policy. The image optimizer is off.
- Route handlers are rate limited per client address (`x-vercel-forwarded-for`, then `x-real-ip`, then `x-forwarded-for`; only trustworthy behind Vercel or a proxy that overwrites them). With a Redis REST store connected (`UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`, or the `KV_REST_API_URL` and `KV_REST_API_TOKEN` that Vercel's Upstash integration sets) every instance counts against the same numbers; without one, or when it does not answer within 0.8 s, each instance counts in memory, which on a host with many instances only blunts abuse. The two image routes also have a site-wide hourly ceiling and draw at most two images at a time per instance. Pages are not limited; the host's firewall should cover them, since they read the chain on every cache miss.
- `/api/refresh` can be called by anyone; it always drops the caches for the pieces it names, but the market-wide views at most once every two seconds.
- Amounts above 2^64 − 1 raw units are refused before they reach an encoder, since the encoders would wrap them.

## Several at once

The cart lives in the browser. Checkout re-reads every listing first, flags pieces that sold or changed price, and checks both balances. With more than one piece the wallet is asked once for a fifteen-minute signing session; each purchase then goes through in turn, is checked again right before it is sent, and the session is revoked when the run ends. If the wallet cannot open a session, every step asks for its own approval.

A collection page can sweep its floor into the cart, and your profile lists or withdraws a selection of pieces the same way.

There is no separate account page: your profile is it, as on other marketplaces. Visitors see what you collected, list and created, and your activity; you also see your balances, offers, auctions, watchlist (followed collections and watched items) and hidden items there. `/vault` still works and forwards to your profile.

## Creating accounts

Listing for the first time, making an offer, opening a THRUSD account and casting all create an account, and the state proof that goes with it is only accepted for roughly ninety slots (about thirteen seconds). An approval that takes longer, such as the new-window prompt the wallet uses on plain `http://localhost`, lets the proof go stale. So for these calls the wallet first approves a two-minute signing session, with no clock running, and the call is then built, proved and signed in one go. Proofs are always fetched inside `build`, right before signing.

The program reads its instruction bytes from the entry registers rather than the transaction body, so it behaves the same when the hosted wallet invokes it on a user's behalf.

## Running

```bash
cd app
npm install
npm run dev            # http://localhost:3000
npm run dev:https      # passkeys stay inside the wallet iframe; asks to trust a local CA once
```

`app/.env.local` holds `THRU_API_KEY` for server-side reads and, optionally, `PATINA_KEEPER_KEY` for settling auctions and `PINATA_JWT` / `PINATA_GATEWAY` for uploads (see Artwork and metadata). All are only read on the server and never shipped to the browser.

## Deploying to Vercel

1. Import the GitHub repository in Vercel and set **Root Directory** to `app`. The framework preset is detected as Next.js.
2. Add the environment variables for Production:
   - `THRU_API_KEY`: the Thru API key from `app/.env.local`.
   - `PATINA_KEEPER_KEY`: the keeper's hex private key from `app/.env.local`; it only pays for keeper transactions.
   - `CRON_SECRET`: any long random string, e.g. `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.
   - `PINATA_JWT` and `PINATA_GATEWAY` (optional): turn on uploads in Create.
   - A Redis store for rate limits (optional, recommended): add Upstash for Redis from the Vercel Marketplace and connect it to the project, which sets its REST address and token. Without it each instance limits on its own.
   - `NEXT_PUBLIC_SITE_URL` (optional): the public address for the sitemap and robots.txt when it is not the Vercel production domain, e.g. a custom domain.
3. Deploy. Every push to `main` deploys again.

A serverless host keeps no process running, so the keeper loop from `src/instrumentation.ts` is off there. Instead `/api/keeper` runs one pass (close finished drops, settle closed auctions) for a caller sending `Authorization: Bearer <CRON_SECRET>`:

- `app/vercel.json` has Vercel's cron call it once a day, which every plan allows.
- `.github/workflows/keeper.yml` calls it every ten minutes once the repository has two secrets: `PATINA_URL` (the site's address, no trailing slash) and `CRON_SECRET` (the same value as in Vercel).

Speed on a serverless host:

- The views that take many chain reads (listings, events, collections, collection and drop pages, piece pages, holdings, the search index) also go to Next's data cache, which every server instance shares, so a fresh instance does not rebuild them from the chain. A trade drops the piece's and the wallet's copies at once; the market-wide views refresh behind the scenes within seconds. Open tabs ask `/api/refresh` when a market event arrives, since only a route handler may clear that cache.
- Explore, collections, drops and activity are regenerated pages: visitors get a ready copy from the CDN, rebuilt in the background every few seconds.
- Plates are served as JPEGs from `/plate/<seed>?sig=<sig>&w=480|720`, drawn on the server by a CPU port of the shader (`src/lib/plate-pixels.ts`) and cached for good. The server signs the plate address of every piece it reads (with the same key as `/media`) and only draws signed seeds, at exactly that address, so nobody can make it draw made-up seeds or skip the CDN by adding to the query string. The browser draws a plate itself when it has no signed address (previews in Create) or the image fails. After a deploy, `npm run warm:plates -- https://<site>` takes the signed addresses from the site's own pieces API and has the CDN make every current plate once.
- Images that pieces point to (https, Arweave, or IPFS through several gateways at once) are fetched once by `/media`, resized to 480 or 720 px WebP and cached by the CDN, the way marketplaces run their own image CDN. The route only serves addresses the server signed (with a key derived from `MEDIA_SECRET`, else `CRON_SECRET`), at exactly that address, so it is not an open proxy and the CDN cannot be skipped. It decodes at most 40 million pixels and 120 animation frames and gives up after 15 s. If it fails, the browser tries the original address.
- A page whose chain read fails shows a retry screen (`src/app/error.tsx`) that tries once by itself.

Other things to know there: the Hobby plan includes 4 hours of function CPU a month, so nothing runs on a timer per open tab, the market-wide views are shared between instances for at least 30 seconds, and the busy list pages rebuild at most that often; caches live in each function instance's memory, and so do rate limits unless a Redis store is connected (above); Vercel Firewall rules can add stricter limits; on HTTPS the wallet's passkey prompts stay inside its own frame.

## Program

Build in WSL or Linux (the Thru toolchain is x86_64 Linux only):

```bash
cd programs/market
RISCV_TOOLCHAIN_ROOT=$HOME/.thru/sdk/toolchain make
thru program upgrade patina_market build/thruvm/bin/patina_market_c.bin --abi patina_market.abi.yaml
```

After changing the ABI, regenerate the TypeScript bindings:

```bash
thru abi codegen --files programs/market/patina_market.abi.yaml --language typescript --output app/src/chain/generated
```

## Scripts

```bash
npm run e2e                     # list / reprice / buy / cancel against betanet
npm run offers                  # vault, royalties, offers
npm run seed:offers             # demo royalties and offers
npm run batch                   # the cart and bulk-tool builders, end to end
npm run auctions                # auctions in both currencies, refunds, reverts, settlement
npm run v3                      # 3.0: listing expiry, auction rules, details, verification, profiles, collection offers
npm run verify -- <mint>        # grant the verified badge (admin key only); add --off to remove it
npm run drops                   # 3.1: drops with an allowlist, limits, selling out, open editions, tampered calls, and their reverts
npm run seed:drops -- [wallet]  # demo drops in every state; extra wallets join the Night Ferry allowlist
npm run warm:plates -- <site>  # have a deployed site draw and cache every current plate
npm run settle                  # one keeper pass: close finished drops, settle every auction past its close
npm run seed                    # adds two demo collections to the shelf
npm run configure -- <mint> 250 # change the fee (admin key only)
npm run migrate:usd -- <mint>   # report what moving the dollar side to <mint> touches; add --apply to do it
```

Script keys live in `app/.keys` and are betanet-only.

## The dollar side

On betanet the dollar is the token with ticker `UUSD` (`tac_rV85xIbDw3lZ33fHXrW8K6I9NpbmPJBS58-tDWVPNj`, 6 decimals). It is what the wallet's deposits and the faucet pay out, and the wallet shows it as plain dollars; the site calls it THRUSD. Testers top up with `thru faucet withdraw uusd <token-account> 100`.

Escrowed offers can only be refunded in the mint the config currently names, so `migrate:usd` withdraws open dollar offers before it switches, then opens new treasury, vault and creator accounts, re-points royalties and moves listing payouts. It refuses to switch while another wallet still has a dollar offer open.

## Known gaps

- Paying in THRU from a passkey wallet (buying or offering) goes through the wallet program's `transfer`; it has not been exercised end to end yet. EOA payments are covered by the scripts.
- Signing sessions (cart checkout, bulk listing) have not been run from a passkey wallet yet. The builders they send are covered by `npm run batch`.
- Auctions have been run end to end with script keys (`npm run auctions`, including the attacks above). A THRUSD bid from a passkey wallet has gone through; a THRU refund to an outbid passkey wallet goes through the same vault transfer as an offer refund and has not been seen yet.
- The claim path (THRU held for a party whose account is gone) is in the program but has not run on chain: the scripts have no way to delete an EOA account to set it up.
- Betanet keeps roughly the last 39 hours of transactions and events. Activity, provenance, price history, sales counts, volume and the analytics are rebuilt from those, so anything older drops out of them. What lives in accounts (listings with their last sale, offers, auctions, drops) is unaffected. Keeping history for good needs an indexer with its own storage.
- Since 2026-12-19 Thru's own test robot runs through the market from a fresh wallet every few seconds: it mints a piece whose whole metadata is `{"name":"Patina v7 Piece"}`, lists, reprices and pulls it, then opens and cancels an auction. The robot calls the market directly, as program 1 of its transactions, while a passkey wallet calls it on its owner's behalf, and the robot never sells, offers, bids, mints or runs a drop. So the event index is asked only for events from before the robot's first one (slot 9,989,755), from another program, or of a kind it never makes; a script listing straight from a key since then is left out with the robot. The node answers such a filter with many empty pages but stops at the end of a slot range, so the history is read in stretches of about a day: a finished stretch is read once a day and shared, the current one on every rebuild. The first read after a deploy takes a minute or two (about 750 requests); a build skips the finished stretches so its workers do not all read them at once.
- A mint from the studio goes to the NFT program alone, which emits no events, so activity reads those from each known collection's own history (the last 50 calls each, a minute at a time): a call that wrote the collection and a new piece of it. Collections whose mint key a drop holds are skipped, since their mints come with a market event. Each such call's time is the node's block time for its slot. Drops opening and closing and collection offers show as rows for the whole collection.
- The node walks every account the market owns for any account listing, about a thousand a page, and the robot has left tens of thousands of listings, auctions and profiles behind. So one walk, at most once a minute, serves every view: it finds the kinds there are few of, plus the listings and auctions written since the walk before, which are read a thousand at a time with the node's batch read. A fresh server reads all of them once (about 50 batch calls, half a minute); after that a walk is about a hundred requests and a third of a second of CPU. A listing shaped like the robot's leftovers (shut, never sold, written three times) is passed over; a real one like that has nothing on sale, so it only drops out of the collections list. The keeper takes the real drops and auctions from these lists, because the node's first page of them is now all the robot's.
- Invalid piece and profile addresses render the not-found page with status 200, because the route's loading state has already streamed.
- Minting from a drop has run end to end with script keys (`npm run drops`); from a passkey wallet it has not been tried yet. A run of several mints goes through one signing session, like the cart.
- "Closes in" is a time estimate from slots; it is anchored on the market config's last write, so it drifts a little when the chain's pace changes.