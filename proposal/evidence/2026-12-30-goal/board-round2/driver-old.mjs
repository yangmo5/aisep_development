// Separate Chrome profile and Studio port for the copied archive.
process.env.BOARD_PORT='4767';
await import('./driver.mjs');
