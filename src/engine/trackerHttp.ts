import { Requests, trackerApi } from './acquisition'

export const trackerHttp = new Requests(trackerApi)
export const networkRefs = new Map([[91, 'TCL'], [4, 'TBM'], [101, 'T2C']])
