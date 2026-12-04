// One import point for the view layer: Preact + hooks + htm (tagged templates, no build step).
import { h, render, Fragment, createContext, cloneElement, toChildArray } from './preact.js';
import {
  useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback, useReducer, useContext,
} from './hooks.js';
import htm from './htm.js';

export const html = htm.bind(h);
export {
  h, render, Fragment, createContext, cloneElement, toChildArray,
  useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback, useReducer, useContext,
};
