// First visit after signing up: pick how FretVision should read sheet music, set it up, and see it working.
// Shown until it is finished or skipped (remembered per account on this device), and only when nothing is set up yet.
import { useEffect, useState } from 'react';
import { keyStatus, PROVIDERS, providerInfo, type AiSettings } from '../ai/providers';
import type { ConnectorState } from '../connector';
import { ConnectorSetup, KeySetup } from './AiSetup';

type Step = 'choose' | 'chat' | 'key' | 'done';

const doneKey = (userId: string | null) => `fretvision.onboarded:${userId ?? 'local'}`;
export const onboardingDone = (userId: string | null) => !!localStorage.getItem(doneKey(userId));
export const markOnboarded = (userId: string | null) => localStorage.setItem(doneKey(userId), String(Date.now()));

interface Props {
  userId: string | null;
  settings: AiSettings;
  onSettings: (s: AiSettings) => void;
  connector: ConnectorState;
  onFinish: () => void;
}

export function Onboarding({ userId, settings, onSettings, connector, onFinish }: Props) {
  const [step, setStep] = useState<Step>('choose');
  const finish = () => {
    markOnboarded(userId);
    onFinish();
  };
  const keyWorks = PROVIDERS.some((p) => keyStatus(settings, p.id) === 'works');
  const chatApp = connector.apps[0]?.client;

  // Already connected from another device: nothing to set up. Connected while on this screen: show that it worked.
  const [connectedAtStart] = useState(() => connector.apps.length > 0);
  useEffect(() => {
    if (connectedAtStart) finish();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connectedAtStart]);
  useEffect(() => {
    if (step === 'chat' && chatApp) setStep('done');
  }, [step, chatApp]);

  return (
    <div className="onb">
      <header className="onb-top">
        <span className="onb-logo">
          <span aria-hidden>◆</span> FretVision
        </span>
        <ol className="onb-progress" aria-label="Setup steps">
          <li className={step === 'choose' ? 'on' : 'past'}>Choose</li>
          <li className={step === 'chat' || step === 'key' ? 'on' : step === 'done' ? 'past' : ''}>Connect</li>
          <li className={step === 'done' ? 'on' : ''}>Start</li>
        </ol>
        <button className="onb-skip" onClick={finish}>
          Skip for now
        </button>
      </header>

      <main className="onb-main">
        {step === 'choose' && (
          <>
            <h1>How should FretVision read your sheet music?</h1>
            <p className="onb-lede">
              An AI reads every note on the page so the hand can play it. Pick the way that suits you. You can add the other later, and the
              built-in lessons and the shared library work without either.
            </p>
            <div className="onb-choices">
              <button className="onb-choice" onClick={() => setStep('chat')}>
                <b>With my Claude or ChatGPT</b>
                <span>No API key. Send a photo of the music in your chat, and it opens here as a lesson. Uses your chat plan.</span>
                <em>About 2 minutes to set up</em>
              </button>
              <button className="onb-choice" onClick={() => setStep('key')}>
                <b>With an API key</b>
                <span>Drop sheets straight onto FretVision. Works with Claude, Amazon Bedrock, OpenAI or Gemini keys; you pay the provider per page.</span>
                <em>Paste a key and you're done</em>
              </button>
            </div>
            <button className="onb-later" onClick={finish}>
              Not now, show me the lessons and the library
            </button>
          </>
        )}

        {step === 'chat' && (
          <>
            <button className="onb-back" onClick={() => setStep('choose')}>
              Back
            </button>
            <h1>Connect your chat</h1>
            <p className="onb-lede">Four steps. This page notices as soon as your chat connects.</p>
            <ConnectorSetup connector={connector} />
            <div className="onb-foot">
              <span className="onb-wait">
                <span className="dot busy" aria-hidden /> Waiting for your chat to connect…
              </span>
              <button className="btn-quiet" onClick={() => setStep('done')}>
                I'll finish this later
              </button>
            </div>
          </>
        )}

        {step === 'key' && (
          <>
            <button className="onb-back" onClick={() => setStep('choose')}>
              Back
            </button>
            <h1>Add an API key</h1>
            <p className="onb-lede">Pick a provider and paste a key. FretVision checks it straight away. FretVision was tuned on Claude, so Claude reads pages best.</p>
            <KeySetup settings={settings} onChange={onSettings} />
            <div className="onb-foot">
              <span />
              <button className="btn-solid" disabled={!keyWorks} onClick={() => setStep('done')}>
                {keyWorks ? 'Continue' : 'Add a working key to continue'}
              </button>
            </div>
          </>
        )}

        {step === 'done' && (
          <>
            <h1>{chatApp ? `${chatApp} is connected.` : keyWorks ? `${providerInfo(settings.provider).short} is ready.` : 'You can finish this any time.'}</h1>
            <p className="onb-lede">
              {chatApp
                ? `Send ${chatApp} a photo of any sheet with "Open this in FretVision". The link it replies with opens the lesson here.`
                : keyWorks
                  ? 'Drop a photo or PDF of any sheet on the next page and press "Teach me this".'
                  : 'The setup is under "How your music gets read" on the next page. Until then, try the built-in lessons or open a song from the library.'}
            </p>
            <button className="btn-solid big" onClick={finish}>
              Go to FretVision
            </button>
          </>
        )}
      </main>
    </div>
  );
}
