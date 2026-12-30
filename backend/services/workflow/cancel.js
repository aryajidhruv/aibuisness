// Thrown inside a running step when the user pressed Stop, so the engine can close the run as cancelled.
class RunCancelled extends Error {
  constructor() {
    super('Run stopped by the user');
    this.name = 'RunCancelled';
  }
}

module.exports = { RunCancelled };
