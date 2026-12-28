/**
 * What to type on the till's own computer. "localhost" is only ever the computer it is typed on, so there the addresses come from the server:
 * the ones under which this computer is known in the shop's network. An office opened from elsewhere already has an address that works for others.
 */
export const tillAddresses = (here: { hostname: string; origin: string }, urls: string[]) =>
  (['localhost', '127.0.0.1', '[::1]'].includes(here.hostname) ? urls : [here.origin]).map((u) => u + '/till')
