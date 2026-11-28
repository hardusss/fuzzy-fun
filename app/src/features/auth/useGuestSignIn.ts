import { useState, useCallback } from 'react';
import { signInAsGuest } from './signIn';


interface UseGuestSignIn {
    loading: boolean;
    signIn: () => void;
    error: string | null;
};

// Same shape as useOAuthSignIn. On success the session provider picks up the new
// session and the router leaves the welcome screen on its own.
export default function useGuestSignIn(): UseGuestSignIn {
    const [loading, setLoading] = useState<boolean>(false);
    const [error, setError] = useState<string | null>(null);

    const signIn = useCallback(async () => {
        try {
            setLoading(true);
            setError(null);

            await signInAsGuest();
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : 'Guest sign-in failed';
            if (__DEV__) console.warn('[auth] guest sign-in failed:', errorMessage);
            setError(errorMessage);
        } finally {
            setLoading(false);
        }
    }, [])

    return { signIn, loading, error };
};
