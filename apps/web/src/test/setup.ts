import '@testing-library/jest-dom/vitest';

// Lets React's act() work in tests that render with react-dom directly.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
