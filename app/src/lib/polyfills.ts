// Must be the first import of the app: @solana/web3.js expects these globals.
import 'react-native-get-random-values';
import 'react-native-url-polyfill/auto';
import { Buffer } from 'buffer';

const scope = globalThis as { Buffer?: typeof Buffer };
if (typeof scope.Buffer === 'undefined') scope.Buffer = Buffer;
