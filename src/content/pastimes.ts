import type { PastimeTable } from '../ai/pedestrians/pastimes';

/** What people do when nothing happens: where they have arrived, and now and then on the way. */
export const PASTIMES: PastimeTable = {
  chat: {
    gestures: ['talkOpen', 'talkBeat', 'talkShrug', 'talkPoint'],
    seconds: [15, 45],
    pair: true,
    likes: { commuter: 3, shopper: 3, dockWorker: 3, nightCrowd: 4 },
  },
  rest: {
    gestures: ['sit', 'sitRead', 'sit'],
    seconds: [25, 70],
    at: 'seat',
    likes: { commuter: 1.5, shopper: 3, dockWorker: 2, nightCrowd: 1.5 },
  },
  browse: {
    gestures: ['browse'],
    seconds: [8, 22],
    at: 'window',
    likes: { commuter: 0.8, shopper: 3, dockWorker: 0.3, nightCrowd: 0.8 },
  },
  lean: {
    gestures: ['lean'],
    seconds: [18, 50],
    at: 'wall',
    likes: { commuter: 0.8, shopper: 0.5, dockWorker: 2, nightCrowd: 2.5 },
  },
  phone: {
    gestures: ['phone'],
    seconds: [14, 40],
    walking: true,
    likes: { commuter: 2, shopper: 1, dockWorker: 0.7, nightCrowd: 1 },
  },
  read: {
    gestures: ['read'],
    seconds: [8, 25],
    walking: true,
    likes: { commuter: 1.5, shopper: 1, dockWorker: 0.4, nightCrowd: 1.2 },
  },
  eat: {
    gestures: ['eat'],
    seconds: [16, 40],
    walking: true,
    likes: { commuter: 0.8, shopper: 0.8, dockWorker: 1.2, nightCrowd: 0.5 },
  },
  lookAround: {
    gestures: ['lookAround'],
    seconds: [6, 14],
    likes: { commuter: 0.4, shopper: 0.7, dockWorker: 0.5, nightCrowd: 0.6 },
  },
  breather: { gestures: ['pant'], seconds: [5, 10], likes: { jogger: 1 } },
};
