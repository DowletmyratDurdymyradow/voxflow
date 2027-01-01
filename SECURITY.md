# Security and privacy

For suspected vulnerabilities, contact the maintainer privately through [GitHub private vulnerability reporting](../../security/advisories/new) when available. Include the affected version, relevant configuration and a synthetic example. Avoid attaching your API key, installed browser profile, audio recordings, transcripts or clipboard contents.

The supported desktop runtime is the x64 Windows installer with Microsoft Edge. Its backend and native bridge listen on loopback. Browser requests to the bridge must originate from the active workspace. This boundary keeps ordinary websites away from the bridge and assumes the local Windows account and its installed processes are trusted.

Set your own Gemini key only in the local installation environment and enable Gemini from the Windows tab. Treat the key as a secret. Keep the backend on loopback. Browser speech, cloud models and some voices are online services. See the [privacy and storage notes](README.md#privacy-and-storage) before using personal data.
