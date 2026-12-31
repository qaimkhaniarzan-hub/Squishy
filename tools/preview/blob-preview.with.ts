import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { SoftBody, WorkArea } from '../../src/shared/softbody';
import { BODY_RADIUS, GRID, PHYS_DT, WIN_SIZE, PIXEL } from '../../src/shared/constants';
import { render