// Vietnamese dictionary: one file per area (merged here), the same keys as ru/en.
import { common } from './common';
import { bg } from './bg';
import { sign } from './sign';
import { screens } from './screens';
import { agents } from './agents';
import { profile } from './profile';
import { tgw } from './tgw';
import { legal } from './legal';
import { x402 } from './x402';
import { swapEvm } from './swapEvm'; // package A
import { usdt0 } from './usdt0'; // package C

export const vi = { ...common, ...bg, ...sign, ...screens, ...agents, ...profile, ...tgw, ...legal, ...x402, ...swapEvm, ...usdt0 };
