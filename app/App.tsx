import { RouterProvider } from 'react-router';
import { router } from './routes';
import { InstallPrompt } from './components/InstallPrompt';
import { RealtimeProvider } from './context/RealtimeContext';

export default function App() {
  return (
    <RealtimeProvider>
      <RouterProvider router={router} />
      <InstallPrompt />
    </RealtimeProvider>
  );
}