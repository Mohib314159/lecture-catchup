/** Reads a module's notes and answers for every question of one sheet, off the main thread. One request, one answer. */
import { placesForSheet, type SheetPlacesRequest } from '@core/notes-places';

self.onmessage = (e: MessageEvent<SheetPlacesRequest>) => self.postMessage(placesForSheet(e.data));
