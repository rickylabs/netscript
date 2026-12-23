/** The file of the app that reads the session. Only its types matter to the samples. */
export type Session = { accessToken: string };
export declare function sessionOf(request: Request): Session;
