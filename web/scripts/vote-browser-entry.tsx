// Used only by vote-browser-test-server.mjs, never a production route.
import React from 'react';
import {createRoot} from 'react-dom/client';
import {ViewerApp} from '../app/page';
createRoot(document.getElementById('root')!).render(<ViewerApp mode={location.pathname.startsWith('/staff')?'staff':'member'} unified={new URLSearchParams(location.search).has('self-pin')}/>);
