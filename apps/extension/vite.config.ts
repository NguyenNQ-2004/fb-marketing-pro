import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { copyFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
export default defineConfig({plugins:[react(),{name:'manifest',closeBundle(){copyFileSync(fileURLToPath(new URL('./manifest.json',import.meta.url)),fileURLToPath(new URL('./dist/manifest.json',import.meta.url)));}}],build:{target:'es2022',rollupOptions:{input:{popup:fileURLToPath(new URL('./popup.html',import.meta.url)),background:fileURLToPath(new URL('./src/background/main.ts',import.meta.url)),groupComposer:fileURLToPath(new URL('./src/content/groupComposer.ts',import.meta.url)),webConnector:fileURLToPath(new URL('./src/content/webConnector.ts',import.meta.url))},output:{entryFileNames:chunk=>['background','groupComposer','webConnector'].includes(chunk.name)?'[name].js':'assets/[name].js'}}}});
