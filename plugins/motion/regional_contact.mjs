// This policy chooses a response to accepted local contact or a distinct social visit. It does not read
// the pointer, own a joint, or change the life/permission record.
export const regionalContact = Object.freeze({
  meta: Object.freeze({
    id: 'regional_contact', name: 'Regional contact and visit responses', domain: 'motion_policy',
    capabilities: ['contact:free_hand','contact:groom','social:acknowledge_visit'], config_schema: {
      type: 'object', properties: { on: { enum: ['repeated_touch', 'deliberate_rub'] }, groom:{enum:['gentle_lean','off']}, visit:{enum:['off','courtesy']} }, additionalProperties: false,
    },
  }),
  choose(contact, config) {
    if(contact.kind==='visit')return config.visit==='courtesy'&&contact.gesture==='hover'&&['L','R'].includes(contact.side)&&
      ['shoulder','sleeve','torso'].includes(contact.region)&&Number.isFinite(contact.dwellMs)&&contact.dwellMs>=1200&&
      ['calm','curious','cheerful','playful','happy','satisfied'].includes(contact.mood)?'courtesy':null;
    if(['hair','crown'].includes(contact.region)){
      if(config.groom!==undefined&&config.groom!=='gentle_lean')return null;
      const receptive=['calm','curious','cheerful','playful','happy','satisfied'].includes(contact.mood);
      return contact.gesture==='rub'&&!contact.continued&&!contact.guarded&&receptive&&Number.isFinite(contact.dwellMs)&&contact.dwellMs>=220&&
        Number.isFinite(contact.tempo)&&contact.tempo<=.65?'lean_in':null;
    }
    if (config.on !== undefined && !['repeated_touch', 'deliberate_rub'].includes(config.on)) return null;
    const rub = contact.gesture === 'rub' && (contact.continued || contact.dwellMs >= 300);
    // Count contains only consecutive, confirmed contacts on this actual cheek
    // inside the bout's recall interval. General tactile arousal should not
    // make a user hit a second, narrower timing window to get this response.
    const taps = config.on !== 'deliberate_rub' && contact.gesture === 'tap' && contact.count >= 3;
    return rub || taps ? 'near_face' : null;
  },
});
