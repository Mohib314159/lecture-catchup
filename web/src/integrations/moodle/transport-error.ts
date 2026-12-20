/** Thrown by the tab transport when the background session check says the user is really signed out. */
export class TransportSignedOut extends Error {
  constructor(message = 'Moodle needs you to sign in.') {
    super(message);
    this.name = 'TransportSignedOut';
  }
}
