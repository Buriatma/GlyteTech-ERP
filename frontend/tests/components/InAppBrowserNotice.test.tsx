import { describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import InAppBrowserNotice, { copyLink } from '../../src/components/InAppBrowserNotice';
import OAuthButtons from '../../src/components/OAuthButtons';

const IG_ANDROID =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/UQ1A.240205.004; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.6778.135 Mobile Safari/537.36 Instagram 358.0.0.47.97 Android';
const IG_IOS =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/21F79 Instagram 358.0.0.30.89 (iPhone15,2; iOS 17_5; en_IN; en; scale=3.00; 1170x2532; 612345678)';
const FB_IOS =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/21F79 [FBAN/FBIOS;FBAV/470.0.0.40.108;]';
const WEBVIEW_ANDROID =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36';
const LINE_IOS =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/21F79 Safari Line/14.8.0';
const CHROME_ANDROID =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.135 Mobile Safari/537.36';
const SAFARI_IOS =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const DESKTOP =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const render = (userAgent: string, emailAction: 'sign up' | 'sign in' = 'sign up') =>
  renderToString(<InAppBrowserNotice emailAction={emailAction} userAgent={userAgent} />).replace(/<!-- -->/g, '');

describe('InAppBrowserNotice', () => {
  it('shows the Instagram iPhone sign-up notice and Chrome / Safari copy button', () => {
    const html = render(IG_IOS, 'sign up');
    expect(html).toContain('<strong class="in-app-notice__title">Google sign-in doesn’t work inside Instagram</strong>');
    expect(html).toContain(
      'Sign up with your email below, it takes a minute. Or open this page in Chrome or Safari to use Google.',
    );
    expect(html).toContain('class="button button--ghost in-app-notice__copy"');
    expect(html).toContain('Copy link for Chrome / Safari');
    expect(html).not.toContain('Tap •••');
  });

  it('uses the sign-in wording on /login', () => {
    const html = render(IG_IOS, 'sign in');
    expect(html).toContain('<strong class="in-app-notice__title">Google sign-in doesn’t work inside Instagram</strong>');
    expect(html).toContain('Sign in with your email below. Or open this page in Chrome or Safari to use Google.');
    expect(html).toContain('Copy link for Chrome / Safari');
  });

  it('names Facebook and "this app", and says "Chrome" only on Android', () => {
    expect(render(FB_IOS, 'sign up')).toContain(
      '<strong class="in-app-notice__title">Google sign-in doesn’t work inside Facebook</strong>',
    );
    expect(render(LINE_IOS, 'sign up')).toContain(
      '<strong class="in-app-notice__title">Google sign-in doesn’t work inside this app</strong>',
    );

    const igAndroid = render(IG_ANDROID, 'sign up');
    expect(igAndroid).toContain('<strong class="in-app-notice__title">Google sign-in doesn’t work inside Instagram</strong>');
    expect(igAndroid).toContain('Sign up with your email below, it takes a minute. Or open this page in Chrome to use Google.');
    expect(igAndroid).toContain('Copy link for Chrome</span>');
    expect(igAndroid).not.toContain('Safari');

    const wvAndroid = render(WEBVIEW_ANDROID, 'sign in');
    expect(wvAndroid).toContain('<strong class="in-app-notice__title">Google sign-in doesn’t work inside this app</strong>');
    expect(wvAndroid).toContain('Sign in with your email below. Or open this page in Chrome to use Google.');
    expect(wvAndroid).toContain('Copy link for Chrome</span>');
  });

  it.each([
    ['Chrome on Android', CHROME_ANDROID],
    ['Safari on iPhone', SAFARI_IOS],
    ['desktop Chrome', DESKTOP],
  ])('renders nothing in %s', (_n, ua) => {
    expect(render(ua)).toBe('');
  });
});

describe('InAppBrowserNotice in the Google button block', () => {
  const google = { id: 'google', name: 'Google' };
  const html = (ua: string) =>
    renderToString(
      <OAuthButtons
        providers={[google]}
        next="/"
        label="Sign up with"
        emailAction="sign up"
        googleHint="Works for new and existing Google accounts."
        divider="or sign up with your email"
        userAgent={ua}
      />,
    ).replace(/<!-- -->/g, '');

  it('replaces the Google button and hint with the notice in an in-app browser', () => {
    const out = html(IG_ANDROID);
    expect(out).toContain('data-testid="in-app-browser-notice"');
    expect(out).not.toContain('data-testid="oauth-google"');
    expect(out).not.toContain('Works for new and existing Google accounts.');
    expect(out).toContain('or sign up with your email');
  });

  it('keeps the Google button and hides the notice in a normal browser', () => {
    const out = html(CHROME_ANDROID);
    expect(out).not.toContain('in-app-browser-notice');
    expect(out).toContain('data-testid="oauth-google"');
    expect(out).toContain('Works for new and existing Google accounts.');
  });

  it('is absent when no provider is enabled', () => {
    expect(renderToString(<OAuthButtons providers={[]} next="/" userAgent={IG_ANDROID} />)).toBe('');
  });
});

describe('copyLink', () => {
  const href = 'https://gstbill.in/register?utm_source=instagram&utm_medium=bio';

  it('copies the full URL, query string included, then reports success', async () => {
    const copy = vi.fn().mockResolvedValue(true);
    const onCopied = vi.fn();
    expect(await copyLink(href, copy, onCopied)).toBe(true);
    expect(copy).toHaveBeenCalledWith(href);
    expect(onCopied).toHaveBeenCalledOnce();
  });

  it('does not claim success when the copy fails', async () => {
    const onCopied = vi.fn();
    expect(await copyLink(href, vi.fn().mockResolvedValue(false), onCopied)).toBe(false);
    expect(onCopied).not.toHaveBeenCalled();
  });
});
