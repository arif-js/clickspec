# Privacy policy for the clickspec recorder extension

Last updated: December 25, 2026

The clickspec recorder is a Chrome extension that records a flow in a web app, so it can be turned into a Playwright test. Recordings are made and kept on your computer. The maintainer has no server, gets no copy of your recordings and collects no usage data.

## What the extension records

It records only after you press **Start**, only on sites you allowed, and only until you press **Stop**. It follows the tab you started in, and tabs opened from it.

A recording can contain:

- the addresses of the pages you visit in the flow
- your clicks, key presses, choices and the text you type
- names of files you pick for an upload, but not the files
- the requests the page makes: address, headers, status, and text bodies up to a size limit
- screenshots of the visible part of the tab, taken when you press **Add screen check** and when you press **Stop**
- the name you give the flow, window size, language, time zone and browser version

## What is hidden

These are not saved:

- text typed in password fields, card fields and one time code fields
- text typed in fields you choose with **Mark a secret field**
- Authorization, Cookie and similar headers
- values with names that look like tokens, keys or passwords in request addresses and bodies
- steps inside payment frames of well known payment providers

**Text you type in other fields is saved**, because the test has to type it again. Page addresses and screenshots are saved as they are. Automatic masking can miss things, so record with test accounts and test data, and check a recording before you share it. **Ignore a region** leaves a part of the page out of the screenshot check. It does not hide it in the picture.

## Where it is kept, and for how long

The latest recording is kept in the extension's own storage in your browser. It is not synced to your Google account. It stays there until you start another recording or remove the extension.

**Export** saves the recording as a zip file in your downloads folder. That file, and the tests you make from it, stay until you delete them.

## When data leaves your computer

Never through this extension. It has no server, account, analytics, ads or tracking, and it sends your recordings nowhere. If you share an exported file or commit it to a repository, the people who can open it can see what it contains.

Your data is never sold, never used for advertising or credit decisions, and never used for anything other than making your recordings. The use of information received from Chrome APIs follows the Chrome Web Store User Data Policy, including the Limited Use requirements.

## Your choices

- Turn site access off at any time in Chrome's extension settings.
- Start another recording to replace the last one.
- Remove the extension to delete everything it stored in the browser.

## Changes and contact

Changes to this policy are published on this page, and its history is public in this repository. Questions: [dev@arifcodes.com](mailto:dev@arifcodes.com).
