# Security policy

## Reporting a vulnerability

Please don't report security problems in a public issue, pull request or discussion.

Report them privately through GitHub: open the repository's **Security** tab and choose **Report a vulnerability**.
If that isn't available to you, write to ewsbackend@gmail.com

Include what you found, how to reproduce it, and what an attacker could do with it. We will confirm we have your
report, keep you posted while we work on a fix, and credit you when the fix ships unless you would
rather stay anonymous. Please give us a reasonable time to fix the problem before you disclose it.

## Supported versions

The site is not versioned. Fixes land on the `dev` branch and reach `main` and the public site from there. Only the
latest code on those branches is supported.

## Scope

In scope:

- The route handlers under `src/app/api/` that proxy outside feeds (SPC, WPC, IEM, NWS, METAR, NEXRAD TVS,
  discussions, geocoding), for example requests that reach hosts they shouldn't, or that get around a rate limit.
- The automation image routes under `src/app/automation/`, including their key exchange at `POST /automation/auth`
  and their `auth_token` tokens.
- Anything that lets one visitor run script in another visitor's browser, or read their saved settings.

Out of scope:

- Problems in EdgeWARN Core; report those to [EdgeWARN Core](https://github.com/ewsofficial/EdgeWARN-Core).
- Problems in upstream data services (NOAA, NWS, SPC, WPC, IEM, Nominatim and others).
- Wrong or late weather data. That is a bug, not a vulnerability; open a normal issue.
- Reports from automated scanners with no working proof of impact.
