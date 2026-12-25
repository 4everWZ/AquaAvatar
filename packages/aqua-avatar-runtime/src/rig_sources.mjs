// Identifiers of the source meshes used to calibrate these reference rigs.
// A matching identifier selects landmarks; it never grants an input or pose owner.
export const MATURE_ROUNDED_RIG_SHA='b90dc1ef9df760d7d6dc3fb7e25bb3bd0e3c02f4898e267ec44fdfdf8025339b';
export const MATURE_HEEL_SUPPORT_RIG_SHA='04f11ccaf8fe4854c0d49b5b66dd02ff32092c44c5aea5303d83ac9f335fb809';
// Exact reviewed geometry family; this is a landmark identity, not owner admission.
export const isMatureRoundedRig=digest=>digest===MATURE_ROUNDED_RIG_SHA||digest===MATURE_HEEL_SUPPORT_RIG_SHA;
