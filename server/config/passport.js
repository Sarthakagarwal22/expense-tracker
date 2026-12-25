const passport = require('passport');
const { Strategy: GoogleStrategy } = require('passport-google-oauth20');
const userModel = require('../models/userModel');

/**
 * Configure Passport session serialization and Google OAuth 2.0 strategy.
 * @returns {import('passport').PassportStatic}
 */
function configurePassport() {
  passport.serializeUser((user, done) => done(null, user.id));

  passport.deserializeUser(async (id, done) => {
    try {
      const user = await userModel.findById(id);
      if (!user) {
        return done(null, false);
      }
      return done(null, user);
    } catch (err) {
      return done(err);
    }
  });

  if (process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET) {
    passport.use(
      new GoogleStrategy(
        {
          clientID: process.env.GOOGLE_CLIENT_ID,
          clientSecret: process.env.GOOGLE_CLIENT_SECRET,
          callbackURL:
            process.env.GOOGLE_CALLBACK_URL || '/api/auth/google-callback',
        },
        async (accessToken, refreshToken, profile, done) => {
          try {
            const email = profile.emails?.[0]?.value;
            if (!email) {
              return done(
                new Error('Google profile did not include an email address.')
              );
            }

            const googleId = profile.id;
            const name = profile.displayName || email;
            const picture = profile.photos?.[0]?.value || null;

            const user = await userModel.upsertFromGoogle({
              googleId,
              email,
              name,
              picture,
            });

            return done(null, user);
          } catch (err) {
            return done(err);
          }
        }
      )
    );
  } else {
    console.warn(
      'Google OAuth environment variables (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET) are not configured; skipping GoogleStrategy registration.'
    );
  }

  return passport;
}

configurePassport.configurePassport = configurePassport;

module.exports = configurePassport;
