export type DeviceSession={base:string;token:string;expiresAt:string;device:any};
export async function getSession():Promise<DeviceSession|null>{return((await chrome.storage.session.get('deviceSession')).deviceSession as DeviceSession|undefined)??null;}
export async function saveSession(session:DeviceSession|null){if(session)await chrome.storage.session.set({deviceSession:session});else await chrome.storage.session.remove('deviceSession');}
