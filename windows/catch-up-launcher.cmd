@echo off
rem Catch-up launcher: opens the Catch-up window in Microsoft Edge.
rem Made for the Catch-up extension with ID __EXTENSION_ID__.
rem
rem Start with Windows: press Win+R, type shell:startup, press Enter, put this file in that folder.
rem Stop it: press Win+R, type shell:startup, delete this file. Nothing else is changed.
rem
rem Several Edge profiles? Add --profile-directory="Profile 1" after msedge (edge://version shows the profile path).
rem App-mode alternative (no tab flash, not tested on Edge): replace the start line with
rem   start "" msedge --app="chrome-extension://__EXTENSION_ID__/app/index.html?launch=startup"
start "" msedge "chrome-extension://__EXTENSION_ID__/app/index.html?launch=startup"
