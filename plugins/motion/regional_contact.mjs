// This policy chooses a response to confirmed local contact. It does not read
// the pointer, own a joint, or change the life/permission record.
export const regionalContact = Object.freeze({
  meta: Object.freeze({
    id: 'regional_contact', name: 'Repeat-touch response', domain: 'motion_policy',
    capabilities: ['contact:free_hand'], config_schema: {
      type: 'object', properties: { on: { enum: ['repeated_touch', 'deliberate_rub'] } }, additionalProperties: false,
    },
  }),
  choose(contact, config) {
    if (config.on !== undefined && !['repeated_touch', 'deliberate_rub'].includes(config.on)) return null;
    const rub = contact.gesture === 'rub' && (contact.continued || contact.dwellMs >= 300);
    // Count contains only consecutive, confirmed contacts on this actual cheek
    // inside the bout's recall interval. General tactile arousal should not
    // make a user hit a second, narrower timing window to get this response.
    const taps = config.on !== 'deliberate_rub' && contact.gesture === 'tap' && contact.count >= 3;
    return rub || taps ? 'near_face' : null;
  },
});
