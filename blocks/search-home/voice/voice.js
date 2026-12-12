/*
 * The browser half of a voice call: join the room the server opened, play the agent, and say what is
 * happening.
 *
 * An ES module that touches no `document`, no `window` and no
 * `fetch`: everything it needs is handed in, so a test can hand it a fake room that fails the way the
 * real one does. The page glue that supplies them is `voice-mount.js`.
 *
 * What it will not do:
 *   - Keep the room token. It is passed to `room.connect()` and nowhere else; nothing here stores it.
 *   - Start a second call while one is starting or running -- a second toggle hangs up the first.
 *   - Leave a room or an <audio> element behind after any failure. Every path that fails after the room
 *     exists goes through `release()`.
 *
 * `livekit` is a *function* returning the library, not the library: the script that defines it is
 * vendored and loaded separately, and a console where it failed to load must say so when the button is
 * pressed instead of throwing at page load.
 */

export default function createVoiceCall({ startSession, livekit, audioHost, onChange, onEvent = () => {} }) {
  let current = 'idle';
  let attempt = 0;
  // What the call in progress owns. Each attempt gets its own, so an attempt that settles after it
  // was abandoned can only clean up after itself and never touches the call that replaced it.
  let active = null;

  function set(state, message = '') {
    current = state;
    onChange(state, message);
  }

  function release(resources) {
    resources.tracks.splice(0).forEach((track) => track.detach());
    resources.audio.splice(0).forEach((element) => element.remove());
    if (resources.room !== null) {
      const leaving = resources.room;
      resources.room = null;
      leaving.disconnect();
    }
    if (active === resources) active = null;
  }

  function hangUp(message = '') {
    attempt += 1;
    if (active !== null) release(active);
    set('idle', message);
  }

  function listen(lk, joined, resources, mine) {
    joined.on(lk.RoomEvent.TrackSubscribed, (track) => {
      if (track.kind !== 'audio') return;
      const element = track.attach();
      resources.audio.push(element);
      resources.tracks.push(track);
      audioHost.appendChild(element);
    });
    joined.on(lk.RoomEvent.ActiveSpeakersChanged, (speakers) => {
      if (mine !== attempt || (current !== 'listening' && current !== 'speaking')) return;
      set(speakers.some((speaker) => !speaker.isLocal) ? 'speaking' : 'listening');
    });
    // Captions: both runtimes publish what each side said as transcriptions. The local participant
    // is the user; a segment's text is replaced under its id until it is final.
    joined.on(lk.RoomEvent.TranscriptionReceived, (segments, participant) => {
      if (mine !== attempt || !participant) return;
      const speaker = participant.identity === joined.localParticipant.identity ? 'user' : 'assistant';
      segments.forEach((segment) => {
        onEvent({ type: 'caption', speaker, id: segment.id, text: segment.text, final: Boolean(segment.final) });
      });
    });
    // Messages on the room's data channel, topic "voice". They can be lost, so they only ever
    // decorate the page; nothing here is a record, and anything unrecognised is ignored.
    joined.on(lk.RoomEvent.DataReceived, (payload, _participant, _kind, topic) => {
      if (mine !== attempt || topic !== 'voice') return;
      let message;
      try {
        message = JSON.parse(new TextDecoder().decode(payload));
      } catch {
        return;
      }
      const data = message?.data;
      if (!data || typeof data !== 'object') return;
      if (message.type === 'session_notice') {
        if (data.kind === 'session_ended') hangUp('The call ended.');
        else if (data.kind === 'user_silence_warning') onEvent({ type: 'notice', kind: data.kind });
      } else if (['handoff_started', 'handoff_updated', 'handoff_result'].includes(message.type)) {
        // Progress messages (submitted, working) carry no text; only the result does.
        onEvent({
          type: 'answer',
          handoffId: String(data.handoffId),
          state: String(data.state),
          text: typeof data.text === 'string' ? data.text : '',
        });
      }
    });
    joined.on(lk.RoomEvent.Disconnected, () => {
      if (resources.room !== joined) return;
      release(resources);
      if (mine === attempt) set('idle');
    });
  }

  async function begin() {
    attempt += 1;
    const mine = attempt;
    const resources = { room: null, audio: [], tracks: [] };
    active = resources;
    set('connecting');
    let credentials;
    try {
      credentials = await startSession();
    } catch (error) {
      release(resources);
      if (mine === attempt) set('error', error.message);
      return;
    }
    if (mine !== attempt) return;
    const lk = livekit();
    if (!lk) {
      release(resources);
      set('error', "Voice isn't available: the audio library didn't load.");
      return;
    }
    const joined = new lk.Room();
    resources.room = joined;
    listen(lk, joined, resources, mine);
    try {
      await joined.connect(credentials.livekit_url, credentials.token);
    } catch {
      release(resources);
      if (mine === attempt) set('error', "Couldn't connect to voice. Try again.");
      return;
    }
    if (mine !== attempt) {
      release(resources);
      return;
    }
    // Browsers hold audio until the page has been allowed to play it. The button press is the
    // gesture that allows it; a refusal is not worth ending a call that can still hear the user.
    try {
      await joined.startAudio();
    } catch {
      // Playback may start later, on the next gesture.
    }
    try {
      await joined.localParticipant.setMicrophoneEnabled(true);
    } catch {
      release(resources);
      if (mine === attempt) {
        set('error', 'Microphone access was blocked. Allow it in your browser and try again.');
      }
      return;
    }
    if (mine !== attempt) {
      release(resources);
      return;
    }
    set('listening');
  }

  async function toggle() {
    if (current === 'connecting' || current === 'listening' || current === 'speaking') {
      hangUp();
      return;
    }
    await begin();
  }

  return { toggle, hangUp, state: () => current };
}
