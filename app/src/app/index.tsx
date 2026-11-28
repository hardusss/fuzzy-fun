import { Redirect } from 'expo-router';
import { useSession } from '@/features/auth/session';

// Entry point. It draws nothing: it only sends the user to the right place.
// The root layout waits for the saved session before rendering, so it is known here.
export default function Index() {
  const { session } = useSession();

  return <Redirect href={session ? '/home' : '/welcome'} />;
}
