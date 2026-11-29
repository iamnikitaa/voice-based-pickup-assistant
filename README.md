# Aro · Voice-Based Pickup Assistant

[![Prototype checks](https://github.com/iamnikitaa/voice-based-pickup-assistant/actions/workflows/check.yml/badge.svg)](https://github.com/iamnikitaa/voice-based-pickup-assistant/actions/workflows/check.yml)

The map says you’ve arrived. Your passenger is at Gate 4 and you’re at Gate 2. This prototype helps both people agree on a meeting point and share one confirmed instruction. The demo supports a fictional metro station and apartment complex, Hindi and English replies, and English, Hindi, or Hinglish location descriptions.

## Start for judging

```sh
docker compose up --build
```

Open **http://localhost:3000/aro**. The root address on port 3000 also opens Aro. The main screen, shared session, and full typed pickup flow work without an `.env` file or any API keys. Use `docker compose down` to stop it.

To run directly, install Node.js 22 or later and use `npm start`. There are no dependencies to install. Run `npm test` for the two-client HTTP tests and venue matching checks.

## Try the core flow without a key

1. Create a **Metro pickup** as the passenger, select **Open join page**, and join in the second tab. Start a location check from either tab.
2. On the passenger tab, choose **Type instead** and enter `Main chai stall ke paas hoon`. The app asks which gate because both have a chai stall. Choose **Gate 4**.
3. Check that the driver tab is still waiting, then confirm on the passenger tab. The driver now sees “Pick up outside Metro Gate 4, next to the chai stall.”
4. On the driver tab, select **Wrong spot**, choose **Type instead**, and enter `I’m at Gate 2`. Both tabs show the dispute. On the passenger tab, select **Yes, same spot**, then choose **I’m here** on the driver tab.

## Optional voice setup

- For server-side transcription, copy `.env.example` to `.env` and supply `OPENAI_API_KEY`. Restart the app. `OPENAI_TRANSCRIPTION_MODEL` defaults to `gpt-transcribe`. Audio clips are posted to the configured transcription provider and are held in memory only while the app processes the request.
- Without a key, the app can use the browser’s built-in speech recognition where available. This may depend on the browser’s online speech service. Select the closest input language, then review the editable transcript. For Hinglish, try the Hindi input setting. Typed input always uses the same venue and confirmation logic.
- On the host, use `http://localhost:3000` for microphone access. For real voice on two phones, open the same **trusted HTTPS** URL on both devices, using an HTTPS reverse proxy or tunnel forwarding to port 3000. On plain HTTP over a trusted local network, both phones can join and type, but browsers may block the microphone. Allow the app through the host firewall if needed.
- Tap **Play prompt** or **Play instruction** to hear the phone’s speech synthesis. Install a matching voice in the device settings if its chosen language is unavailable. Text remains visible.

## Two-phone demo

On the first device, choose a scenario and role, then create the session. Join from a second device using the six-character code. For a desktop demo, select **Open join page** to open the other role in a separate tab. Either side can start. Use the table below for inputs. Type any phrase to exercise the same confirmation flow when voice is unavailable.

| Case | Steps and expected result |
| --- | --- |
| English metro | Say “I’m outside Gate 4 next to the chai stall.” Confirm, watch the instruction arrive on the driver’s screen, and choose **I’m here**. |
| Hindi apartment | On the waiting device choose Hindi. On the partner device choose English. Say “मैं टावर बी के सर्विस गेट के बाहर, गार्ड केबिन के पास हूँ।” Confirm. The partner sees “Meet outside Tower B’s service gate, next to the guard cabin.” |
| Hinglish clarification | Say “Main chai stall ke paas hoon.” The app offers Gate 2 and Gate 4. Say “चार,” tap Gate 4, or type it. The app keeps the chai stall in the read-back. |
| Correct a misheard gate | Enter “Gate 2” as an example of a misheard transcript. Choose **Edit**, change it to “Gate 4,” and confirm. Check that the driver only sees Gate 4. This test uses text deliberately. |
| Wrong spot | From a confirmed Gate 4 pickup, have the driver choose **Wrong spot** and report “I’m at Gate 2.” Check that both screens show the dispute. On the passenger’s phone, confirm Gate 4 again or describe and confirm a new spot. |

Sessions last one hour and reset when the app restarts. Refreshing a tab keeps its role while the session is active. Only the waiting person can see the draft. The server publishes a pickup when that person confirms it, and a reported mismatch pauses the instruction until they respond. Venue matching covers the listed demo gates, entrances and landmarks. The demo uses fictional venue data without GPS coordinates.
