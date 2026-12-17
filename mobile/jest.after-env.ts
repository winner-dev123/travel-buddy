import { configure } from '@testing-library/react-native';

// findBy*/waitFor give a screen 3 s (the default is 1 s): CI machines with coverage on are slow
// enough that a first render with its queries sometimes needs more.
configure({ asyncUtilTimeout: 3000 });
