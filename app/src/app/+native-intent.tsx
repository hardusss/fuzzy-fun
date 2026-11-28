// expo-router calls this for every link that opens the app, before it navigates.
//
// The OAuth return link (fuzzy:?code=… or fuzzy:?error=…) is not a screen: the code
// is read in features/auth/signIn.ts. Left alone, the router would open "/" for it,
// index would redirect, and the welcome screen would be mounted again, losing its
// loading and error state. Pointing it at the screen already on top keeps it in place.
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }): string {
  const isAuthReturn = /[?&#](code|error|error_description)=/.test(path);
  if (isAuthReturn && !initial) return '/welcome';
  return path;
}
