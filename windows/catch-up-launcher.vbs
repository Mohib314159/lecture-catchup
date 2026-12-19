' Catch-up launcher (silent version): opens the Catch-up window in Microsoft Edge without
' flashing a command window. Made for the Catch-up extension with ID __EXTENSION_ID__.
'
' Start with Windows: press Win+R, type shell:startup, press Enter, put this file in that folder.
' Stop it: press Win+R, type shell:startup, delete this file. Nothing else is changed.
' Note: Windows is phasing out VBScript. If this stops working, use the .cmd launcher instead.
Set shell = CreateObject("WScript.Shell")
shell.Run "msedge ""chrome-extension://__EXTENSION_ID__/app/index.html?launch=startup""", 1, False
