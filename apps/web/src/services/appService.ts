import { IS_DEMO_MODE } from '../config/demoConfig';
import { apiAppService } from './apiService';
import type { MockAppService } from './mockService';
// Dynamic import keeps the mock implementation out of an API-only runtime initialization.
const selected=IS_DEMO_MODE?(await import('./mockService')).mockAppService:apiAppService;
if(!IS_DEMO_MODE)void apiAppService.initialize();
type Synchronous = 'subscribe' | 'getStoreSnapshot' | 'isMediaReferenced' | 'dismissSchemaMigrationNotice' | 'resetDemoDatabase';
type ServiceFacade = { [K in keyof MockAppService]: MockAppService[K] extends (...args: infer A) => infer R ? (...args:A) => K extends Synchronous ? R : R | Promise<R> : MockAppService[K] };
export const appService=selected as unknown as ServiceFacade;
