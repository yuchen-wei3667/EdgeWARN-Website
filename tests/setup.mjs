import { register } from 'node:module';

// The automation tests expect the original deployment's home point; production reads it from the environment.
process.env.AUTOMATION_HOME_LAT ??= '41.0';
process.env.AUTOMATION_HOME_LON ??= '-73.8';
process.env.AUTOMATION_HOME_NAME ??= 'Edgemont';
process.env.AUTOMATION_HOME_LABEL ??= 'Edgemont, NY';
process.env.AUTOMATION_HOME_TIME_ZONE ??= 'America/New_York';

register(new URL('./resolve-hooks.mjs', import.meta.url));
