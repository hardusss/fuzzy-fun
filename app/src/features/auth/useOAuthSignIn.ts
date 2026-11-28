import { useState, useCallback } from 'react';
import { signInWithOAuth } from './signIn';
import type { Provider } from '@supabase/supabase-js';


interface UseOAuthSignIn {
    loading: boolean;
    signIn: () => void;
    error: string | null;
};

export default function useOAuthSignIn(provider: Provider): UseOAuthSignIn {
    const [loading, setLoading] = useState<boolean>(false);
    const [error, setError] = useState<string | null>(null);

    const signIn = useCallback(async () => {
        try {
            setLoading(true);
            setError(null);

            const isSuccess = await signInWithOAuth(provider)
            if (isSuccess) {return true;}
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : 'Auth failed';
            setError(errorMessage);
            return false; 
        } finally {
            setLoading(false);
        }
    }, [])

    return { signIn, loading, error };
};