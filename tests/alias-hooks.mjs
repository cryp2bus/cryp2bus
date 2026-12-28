// Lets node --test load app modules that import through the "@/" alias (src/).
import { register } from 'node:module';

register('./alias-loader.mjs', import.meta.url);
