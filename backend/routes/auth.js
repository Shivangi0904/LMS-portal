const express = require('express');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const nodemailer = require('nodemailer');
const { authMiddleware, facultyMiddleware } = require('../middleware/auth');
const User = require('../models/User');
const Otp = require('../models/Otp');
const { createGoogleDriveAuthUrl, saveGoogleDriveConnection } = require('../services/googleDriveService');
const { createMicrosoftAuthUrl, saveOneDriveConnection } = require('../services/oneDriveService');

const router = express.Router();

// Email transporter configuration
const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    user: process.env.EMAIL_USER || 'test@gmail.com',
    pass: process.env.EMAIL_PASS || 'password123'
  }
});

router.post('/register', async (req, res) => {
  try {
    const { name, email, password, role } = req.body;
    
    let user = await User.findOne({ email });
    if (user) {
      return res.status(400).json({ message: 'User already exists' });
    }

    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(password, salt);
    
    const otpCode = Math.floor(100000 + Math.random() * 900000).toString();

    // Delete any existing OTP for this email
    await Otp.deleteMany({ email });

    const newOtp = new Otp({
      email,
      otp: otpCode,
      tempUserData: {
        name,
        password: hashedPassword,
        role
      }
    });

    await newOtp.save();

    try {
      await transporter.sendMail({
        from: process.env.EMAIL_USER || 'test@gmail.com',
        to: email,
        subject: 'Verify your LMS Portal account',
        text: `Your OTP for verification is: ${otpCode}. It will expire in 5 minutes.`
      });
      return res.json({ message: 'OTP sent to email', requiresOtp: true });
    } catch (emailErr) {
      console.error('Email send failed. Make sure EMAIL_USER and EMAIL_PASS are set in .env. Mocking OTP success for now. OTP is: ', otpCode);
      return res.json({ message: 'OTP sent to email (mocked: ' + otpCode + ')', requiresOtp: true, mockOtp: otpCode });
    }
  } catch (err) {
    console.error(err.message);
    res.status(500).send('Server error');
  }
});

router.post('/resend-otp', async (req, res) => {
  try {
    const { email } = req.body;

    let user = await User.findOne({ email });
    if (user) {
      return res.status(400).json({ message: 'User already verified and exists' });
    }

    const existingOtp = await Otp.findOne({ email });
    if (!existingOtp) {
      return res.status(400).json({ message: 'No pending registration found for this email. Please register again.' });
    }

    const otpCode = Math.floor(100000 + Math.random() * 900000).toString();
    existingOtp.otp = otpCode;
    existingOtp.createdAt = Date.now(); // reset expiry timer
    await existingOtp.save();

    try {
      await transporter.sendMail({
        from: process.env.EMAIL_USER || 'test@gmail.com',
        to: email,
        subject: 'Verify your LMS Portal account (Resend)',
        text: `Your new OTP for verification is: ${otpCode}. It will expire in 5 minutes.`
      });
      return res.json({ message: 'New OTP sent to email' });
    } catch (emailErr) {
      console.error('Email send failed. Mocking OTP success for now. OTP is: ', otpCode);
      return res.json({ message: 'New OTP sent to email (mocked: ' + otpCode + ')', mockOtp: otpCode });
    }
  } catch (err) {
    console.error(err.message);
    res.status(500).send('Server error');
  }
});

router.post('/verify-otp', async (req, res) => {
  try {
    const { email, otp } = req.body;
    
    const otpRecord = await Otp.findOne({ email });
    
    if (!otpRecord) {
      return res.status(400).json({ message: 'OTP expired or not found. Please register again.' });
    }
    
    if (otpRecord.otp !== otp) {
      return res.status(400).json({ message: 'Invalid OTP' });
    }

    let user = await User.findOne({ email });
    if (user) {
       await Otp.deleteMany({ email });
       return res.status(400).json({ message: 'User already exists' });
    }
    
    // Create actual user
    user = new User({
      name: otpRecord.tempUserData.name,
      email: otpRecord.email,
      password: otpRecord.tempUserData.password,
      role: otpRecord.tempUserData.role,
      isVerified: true
    });

    await user.save();
    await Otp.deleteMany({ email }); // clear OTP
    
    const payload = { id: user.id, role: user.role };
    jwt.sign(payload, process.env.JWT_SECRET || 'super_secret_jwt_key_here', { expiresIn: '1d' }, (err, token) => {
      if (err) throw err;
      res.json({ message: 'Account created successfully', token, user: { id: user.id, name: user.name, email: user.email, role: user.role } });
    });
  } catch (err) {
    console.error(err.message);
    res.status(500).send('Server error');
  }
});

router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;

    let user = await User.findOne({ email });
    if (!user) {
      return res.status(400).json({ message: 'Invalid Credentials' });
    }

    if (!user.isVerified) {
       return res.status(400).json({ message: 'Please verify your email first by registering again' });
    }

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      return res.status(400).json({ message: 'Invalid Credentials' });
    }

    const payload = {
      id: user.id,
      role: user.role
    };

    jwt.sign(
      payload,
      process.env.JWT_SECRET || 'super_secret_jwt_key_here',
      { expiresIn: '1d' },
      (err, token) => {
        if (err) throw err;
        res.json({ token, user: { id: user.id, name: user.name, email: user.email, role: user.role } });
      }
    );
  } catch (err) {
    console.error(err.message);
    res.status(500).send('Server error');
  }
});

router.get('/me', authMiddleware, async (req, res) => {
  try {
    const user = await User.findById(req.user.id).select('-password -otp');
    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    res.json({
      id: user._id,
      name: user.name,
      email: user.email,
      role: user.role,
      googleDriveConnected: Boolean(user.googleDrive?.connected),
      googleDriveFolderId: user.googleDrive?.folderId || null,
      oneDriveConnected: Boolean(user.oneDrive?.connected),
      selectedStorage: user.selectedStorage || null
    });
  } catch (err) {
    console.error(err.message);
    res.status(500).send('Server error');
  }
});

router.get('/google-drive/connect', authMiddleware, facultyMiddleware, async (req, res) => {
  try {
    const authUrl = createGoogleDriveAuthUrl(req.user.id);
    res.json({ authUrl });
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ message: err.message || 'Failed to start Google Drive connection' });
  }
});

router.get('/microsoft', authMiddleware, facultyMiddleware, async (req, res) => {
  try {
    const authUrl = createMicrosoftAuthUrl(req.user.id);
    res.redirect(authUrl);
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ message: err.message || 'Failed to start OneDrive connection' });
  }
});

router.get('/google-drive/callback', async (req, res) => {
  const frontendBaseUrl = process.env.FRONTEND_URL || 'http://localhost:3000';

  try {
    const { code, state, error: googleError } = req.query;

    // Google redirects here with ?error=access_denied if user is not a test user
    if (googleError) {
      console.error('[Google Drive Callback] Google returned error:', googleError);
      console.error('  → If "access_denied": Add the faculty\'s Gmail to Google Cloud Console → OAuth consent screen → Test users');
      return res.redirect(`${frontendBaseUrl}/dashboard?provider=google&status=error`);
    }

    if (!code || !state) {
      console.error('[Google Drive Callback] Missing code or state in callback');
      return res.redirect(`${frontendBaseUrl}/dashboard?provider=google&status=error`);
    }

    await saveGoogleDriveConnection(code, state);
    console.log('[Google Drive Callback] Successfully connected Google Drive');
    return res.redirect(`${frontendBaseUrl}/dashboard?provider=google&status=connected`);
  } catch (err) {
    console.error('[Google Drive Callback] Error:', err.message);
    return res.redirect(`${frontendBaseUrl}/dashboard?provider=google&status=error`);
  }
});

router.delete('/google-drive/disconnect', authMiddleware, facultyMiddleware, async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    user.googleDrive.connected = false;
    user.googleDrive.accessToken = '';
    user.googleDrive.refreshToken = '';
    user.googleDrive.folderId = '';
    user.googleDrive.connectedAt = null;

    if (user.selectedStorage === 'google') {
      user.selectedStorage = user.oneDrive?.connected ? 'onedrive' : undefined;
    }

    await user.save();

    res.json({ message: 'Google Drive disconnected', selectedStorage: user.selectedStorage || null });
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ message: 'Failed to disconnect Google Drive' });
  }
});

router.get('/microsoft/connect', authMiddleware, facultyMiddleware, async (req, res) => {
  try {
    const authUrl = createMicrosoftAuthUrl(req.user.id);
    res.json({ authUrl });
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ message: err.message || 'Failed to start OneDrive connection' });
  }
});

router.get('/microsoft/callback', async (req, res) => {
  const frontendBaseUrl = process.env.FRONTEND_URL || 'http://localhost:3000';

  try {
    const { code, state, error: msError, error_description: msErrorDesc } = req.query;

    // Microsoft redirects here with ?error=... if something went wrong
    if (msError) {
      console.error('[Microsoft Callback] Microsoft returned error:', msError);
      console.error('[Microsoft Callback] Description:', msErrorDesc);
      console.error('  → Common fixes:');
      console.error('    1. Use the secret VALUE (not secret ID) in MICROSOFT_CLIENT_SECRET');
      console.error('    2. Verify MICROSOFT_REDIRECT_URI matches Azure Portal exactly');
      console.error('    3. Check MICROSOFT_TENANT_ID is correct (use "common" for any account)');
      return res.redirect(`${frontendBaseUrl}/dashboard?provider=onedrive&status=error`);
    }

    if (!code || !state) {
      console.error('[Microsoft Callback] Missing code or state in callback');
      return res.redirect(`${frontendBaseUrl}/dashboard?provider=onedrive&status=error`);
    }

    await saveOneDriveConnection(code, state);
    console.log('[Microsoft Callback] Successfully connected OneDrive');
    return res.redirect(`${frontendBaseUrl}/dashboard?provider=onedrive&status=connected`);
  } catch (err) {
    console.error('[Microsoft Callback] Token exchange error:', err.response?.data || err.message);
    console.error('  → If AADSTS7000215: Check that MICROSOFT_CLIENT_SECRET is the secret VALUE, not the ID');
    return res.redirect(`${frontendBaseUrl}/dashboard?provider=onedrive&status=error`);
  }
});

router.delete('/microsoft/disconnect', authMiddleware, facultyMiddleware, async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    user.oneDrive.connected = false;
    user.oneDrive.accessToken = '';
    user.oneDrive.refreshToken = '';
    user.oneDrive.connectedAt = null;

    if (user.selectedStorage === 'onedrive') {
      user.selectedStorage = user.googleDrive?.connected ? 'google' : undefined;
    }

    await user.save();

    res.json({ message: 'OneDrive disconnected', selectedStorage: user.selectedStorage || null });
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ message: 'Failed to disconnect OneDrive' });
  }
});

router.put('/storage-provider', authMiddleware, facultyMiddleware, async (req, res) => {
  try {
    const { selectedStorage } = req.body;

    if (!['google', 'onedrive'].includes(selectedStorage)) {
      return res.status(400).json({ message: 'selectedStorage must be either google or onedrive' });
    }

    const user = await User.findById(req.user.id);
    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    if (selectedStorage === 'google' && !user.googleDrive?.connected) {
      return res.status(400).json({ message: 'Google Drive is not connected' });
    }

    if (selectedStorage === 'onedrive' && !user.oneDrive?.connected) {
      return res.status(400).json({ message: 'OneDrive is not connected' });
    }

    user.selectedStorage = selectedStorage;
    await user.save();

    res.json({ message: 'Storage provider updated', selectedStorage: user.selectedStorage });
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ message: 'Failed to update storage provider' });
  }
});

module.exports = router;
