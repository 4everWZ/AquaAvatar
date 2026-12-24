/** The renderer receives an accepted activity decision, not authority to mutate Life. */
export type Activity = 'idle' | 'sit' | 'nap' | 'read' | 'eat' | 'walk';
export type ActivityMotor = 'idle' | 'eat' | 'read' | 'walk';
export type HandObject = 'book' | 'snack' | null;
export type PresentationStatus = 'selected' | 'unavailable' | 'blocked' | 'route_owned' | 'toy_owned';
export interface LifePresentationInput {
  readonly revision: number;
  readonly posture: Activity;
  readonly display_posture?: Activity;
  readonly book?: string;
  readonly reading?: Readonly<{phase?: string | null}> | null;
  readonly motion?: unknown;
  readonly toys?: unknown;
}
export type PresentationHost = Readonly<{modelEpoch: number; floor?: boolean; blocked?: boolean}>;
export type ActivityContext = Readonly<{revision: number; modelEpoch: number; activity: Activity;
  book: 'hand'|'unconfirmed'; readingPhase: string|null; blocked: boolean; route: boolean; toy: boolean; floor: boolean}>;
export type ActivityRequest = Readonly<{support:'feet'|'floor'; motor: ActivityMotor; object: HandObject}>;
export type ActivityPlan = ActivityRequest & Readonly<{revision:number; modelEpoch:number; activity:Activity;
  provider:string|null; generation:number; status:PresentationStatus}>;
export type ActivityDraw = Readonly<{plan:ActivityPlan; object:HandObject}>;
export type PresentationReceipt = ActivityDraw & Readonly<{revision:number; modelEpoch:number; floorHeld:boolean}>;
export const ACTIVITY_SURFACES: readonly Activity[];
export const EMPTY_ACTIVITY: ActivityPlan;
export function activityContext(life:LifePresentationInput, host:PresentationHost):ActivityContext|null;
export function safeActivity(ctx:ActivityContext,status?:Exclude<PresentationStatus,'selected'>):ActivityPlan;
export function admitActivityPlan(ctx:ActivityContext,requested:unknown,provider:string,generation:number):ActivityPlan|null;
export function presentedHandActivity(weights:Readonly<{read:number;eat:number}>|null|undefined, plan?:ActivityPlan|null):Readonly<{read:number;eat:number}>;
