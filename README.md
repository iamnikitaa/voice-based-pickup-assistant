# Aro. Voice-Based Pickup Assistant

[![Prototype checks](https://github.com/iamnikitaa/voice-based-pickup-assistant/actions/workflows/check.yml/badge.svg)](https://github.com/iamnikitaa/voice-based-pickup-assistant/actions/workflows/check.yml)

The map says you’ve arrived, but your passenger is waiting near Pal Kirana Store and you’re by the pharmacy. Aro lets both people agree on one meeting point using a spoken or typed landmark or address. It supports ride pickups and delivery handoffs. The interface offers Hindi and English and shares the speaker’s description as confirmed.

## Start for judging

```sh
docker compose up --build
```

Open **http://localhost:3000/aro**. The root address on port 3000 also opens Aro. The main screen, shared session, and full typed pickup flow work without an `.env` file or any API keys. Use `docker compose down` to stop it.

To run directly, install Node.js 22 or later and use `npm start`. There are no dependencies to install. Run `npm test` for the two-client HTTP and landmark checks.

## Try the core flow without a key

1. Create a **Ride pickup** as the passenger. Use **Share pickup link** to send the invite, or use **Open join page** for a second browser tab. The other person taps **Join pickup session**. Either person can start a location check.
2. Choose **Type instead** and enter `Main shop ke paas hoon`. Aro asks which shop. Reply `Pal Kirana Store ke paas`.
3. Check that the driver tab is still waiting, then confirm. The driver now sees `Pal Kirana Store ke paas`.
4. On the driver tab, select **Wrong spot** and enter `Outside Gandhi Pharmacy, on Lake Road`. Both tabs show the dispute. The passenger can verify the original spot or confirm a new one. The driver can then choose **I’m here**.

## Optional voice setup

- For server-side transcription, copy `.env.example` to `.env` and supply `OPENAI_API_KEY`. Restart the app. `OPENAI_TRANSCRIPTION_MODEL` defaults to `gpt-transcribe`. Audio clips are posted to the configured transcription provider and are held in memory only while the app processes the request.
- Without a key, the app can use the browser’s built-in speech recognition where available. This may depend on the browser’s online speech service. Select the closest input language, then review the editable transcript. For Hinglish, try the Hindi input setting. Typed input uses the same landmark and confirmation flow.
- On the host, use `http://localhost:3000` for microphone access. For real voice on two phones, open the same **trusted HTTPS** URL on both devices, using an HTTPS reverse proxy or tunnel forwarding to port 3000. On plain HTTP over a trusted local network, both phones can join and type, but browsers may block the microphone. Allow the app through the host firewall if needed.
- Tap **Play prompt** or **Play instruction** to hear the phone’s speech synthesis. Install a matching voice in the device settings if its chosen language is unavailable. Text remains visible.

On the confirmation screen, **Add my location** requests one position fix from the browser. Review the estimated accuracy, remove the pin if needed, then confirm. The other person can open the confirmed pin in Google Maps. Location permission, a supported browser, and HTTPS or localhost are needed for capture. The landmark flow is available without location sharing or a maps API key.

## Two-phone demo

On the first device, choose a scenario and role, then create the session. Join from a second device using the six-character code. For a desktop demo, select **Open join page** to open the other role in a separate tab. Either side can start. Use the table below for inputs. Type any phrase to exercise the same confirmation flow when voice is unavailable.

| Case | Steps and expected result |
| --- | --- |
| English ride | Say “Blue bench beside the Lake Road bus stop.” Confirm, watch it arrive on the driver’s screen, and choose **I’m here**. |
| Hindi delivery | Say or type “पाल किराना स्टोर के पास” and confirm. The other device shows the same landmark text, even if its interface is in English. |
| Hinglish clarification | Say “Main shop ke paas hoon.” Give the shop’s name when Aro asks for a recognizable landmark. |
| Transcript correction | Choose **Edit** and fix a misspelled shop name before sharing. Check that the driver receives the confirmed name. |

Sessions last one hour and reset when the app restarts. Refreshing a tab keeps its role while the session is active. Only the waiting person can see the draft. The server publishes a pickup when that person confirms it, and a reported mismatch pauses the instruction until they respond. Landmark wording comes from the participants. Aro does not geocode or look up businesses.
