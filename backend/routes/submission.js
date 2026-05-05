const express = require('express');
const mongoose = require('mongoose');
const multer = require('multer');
const axios = require('axios');
const { authMiddleware, facultyMiddleware } = require('../middleware/auth');
const Submission = require('../models/Submission');
const Assignment = require('../models/Assignment');
const User = require('../models/User');
const { uploadSubmissionAssets } = require('../services/storageService');

const router = express.Router();

const MAX_ZIP_SIZE_BYTES = Number(process.env.MAX_ZIP_SIZE_BYTES || 20 * 1024 * 1024);
const MAX_IMAGE_SIZE_BYTES = Number(process.env.MAX_IMAGE_SIZE_BYTES || 5 * 1024 * 1024);
const MAX_SCREENSHOTS = Number(process.env.MAX_SCREENSHOTS || 5);

const zipMimeTypes = new Set([
  'application/zip',
  'application/x-zip-compressed',
  'multipart/x-zip',
  'application/octet-stream'
]);

function isZipFile(file) {
  const lowerName = file.originalname.toLowerCase();
  return lowerName.endsWith('.zip') && zipMimeTypes.has(file.mimetype);
}

function isImageFile(file) {
  return file.mimetype.startsWith('image/');
}

function isValidGithubUrl(url) {
  if (!url) {
    return true;
  }

  try {
    const parsed = new URL(url);
    return parsed.hostname === 'github.com' || parsed.hostname === 'www.github.com';
  } catch (error) {
    return false;
  }
}

function normalizeSubmission(submission) {
  const data = submission.toObject ? submission.toObject() : submission;
  const zipUrl = data.zipUrl || data.zipFileUrl || '';
  const imageUrls = (data.imageUrls && data.imageUrls.length ? data.imageUrls : data.screenshots) || [];
  const githubUrl = data.githubUrl || data.githubLink || '';
  const readmeUrl = data.readmeUrl || '';

  return {
    ...data,
    zipUrl,
    zipFileUrl: zipUrl,
    imageUrls,
    screenshots: imageUrls,
    githubUrl,
    githubLink: githubUrl,
    readmeUrl
  };
}

function getUploadedImages(files) {
  return [
    ...(files.images || []),
    ...(files.screenshots || [])
  ];
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_ZIP_SIZE_BYTES,
    files: MAX_SCREENSHOTS + 1
  },
  fileFilter: (req, file, cb) => {
    if (file.fieldname === 'zipFile') {
      if (!isZipFile(file)) {
        return cb(new Error('Only ZIP files are allowed for zipFile'));
      }
      return cb(null, true);
    }

    if (file.fieldname === 'images' || file.fieldname === 'screenshots') {
      if (!isImageFile(file)) {
        return cb(new Error('Only image files are allowed for screenshots'));
      }
      return cb(null, true);
    }

    return cb(new Error(`Unexpected upload field: ${file.fieldname}`));
  }
});

const uploadSubmissionFiles = upload.fields([
  { name: 'zipFile', maxCount: 1 },
  { name: 'images', maxCount: MAX_SCREENSHOTS },
  { name: 'screenshots', maxCount: MAX_SCREENSHOTS }
]);

function runUploadMiddleware(req, res) {
  return new Promise((resolve, reject) => {
    uploadSubmissionFiles(req, res, (error) => {
      if (error) {
        reject(error);
        return;
      }
      resolve();
    });
  });
}

async function getAssignmentWithAccessCheck(assignmentId, facultyId) {
  const assignment = await Assignment.findById(assignmentId).populate('classroom');
  if (!assignment) {
    return null;
  }

  if (
    facultyId &&
    assignment.classroom?.faculty?.toString() !== facultyId.toString()
  ) {
    throw new Error('Not authorized to access submissions for this assignment');
  }

  return assignment;
}

router.post('/submit', authMiddleware, async (req, res) => {
  try {
    await runUploadMiddleware(req, res);
  } catch (error) {
    const message = error instanceof multer.MulterError
      ? error.message
      : error.message || 'File upload failed';
    return res.status(400).json({ message });
  }

  try {
    const { assignmentId, readmeText, teammateEmails, prnNumber } = req.body;
    const githubUrl = (req.body.githubUrl || req.body.githubLink || '').trim();
    const studentRollNumber = (req.body.rollNumber || '').trim();

    if (!assignmentId) {
      return res.status(400).json({ message: 'assignmentId is required' });
    }

    if (!isValidGithubUrl(githubUrl)) {
      return res.status(400).json({ message: 'GitHub URL must be a valid github.com link' });
    }

    const zipFile = req.files?.zipFile?.[0];
    const imageFiles = getUploadedImages(req.files || {});

    if (!zipFile) {
      return res.status(400).json({ message: 'ZIP file is required for every submission' });
    }

    if (!imageFiles.length) {
      return res.status(400).json({ message: 'At least one screenshot is required for every submission' });
    }

    if (imageFiles.length > MAX_SCREENSHOTS) {
      return res.status(400).json({ message: `You can upload up to ${MAX_SCREENSHOTS} screenshots` });
    }

    if (zipFile.size > MAX_ZIP_SIZE_BYTES) {
      return res.status(400).json({ message: `ZIP file must be ${Math.floor(MAX_ZIP_SIZE_BYTES / (1024 * 1024))}MB or smaller` });
    }

    if (imageFiles.some((file) => file.size > MAX_IMAGE_SIZE_BYTES)) {
      return res.status(400).json({ message: `Each screenshot must be ${Math.floor(MAX_IMAGE_SIZE_BYTES / (1024 * 1024))}MB or smaller` });
    }

    const assignment = await Assignment.findById(assignmentId).populate('classroom');
    if (!assignment) {
      return res.status(404).json({ message: 'Assignment not found' });
    }

    if (new Date() > new Date(assignment.deadline)) {
      return res.status(400).json({ message: 'Deadline has passed' });
    }

    const student = await User.findById(req.user.id);
    if (!student) {
      return res.status(404).json({ message: 'Student not found' });
    }

    const faculty = await User.findById(assignment.classroom.faculty);
    if (!faculty) {
      return res.status(404).json({ message: 'Faculty not found for this assignment' });
    }

    let teammateIds = [];
    if (teammateEmails) {
      try {
        const emailsArray = JSON.parse(teammateEmails);
        if (emailsArray.length > 3) {
          return res.status(400).json({ message: 'Maximum 3 teammates allowed' });
        }
        const users = await User.find({ email: { $in: emailsArray } });
        teammateIds = users.map((user) => user._id);
      } catch (error) {
        return res.status(400).json({ message: 'Invalid teammateEmails payload' });
      }
    }

    let rollNumber = studentRollNumber;
    if (!rollNumber && assignment.classroom.enrolledRoster) {
      const rosterEntry = assignment.classroom.enrolledRoster.find((entry) => entry.email === student.email);
      if (rosterEntry) {
        rollNumber = rosterEntry.rollNumber;
      }
    }

    if (!faculty.googleDrive?.connected && !faculty.oneDrive?.connected) {
      return res.status(400).json({ message: 'Cannot submit: Your faculty has not configured a cloud storage drive yet. Please ask them to connect one.' });
    }

    if (faculty.selectedStorage === 'google' && !faculty.googleDrive?.connected) {
      return res.status(400).json({ message: 'Cannot submit: Your faculty selected Google Drive but it is currently disconnected. Please notify them.' });
    }

    if (faculty.selectedStorage === 'onedrive' && !faculty.oneDrive?.connected) {
      return res.status(400).json({ message: 'Cannot submit: Your faculty selected OneDrive but it is currently disconnected. Please notify them.' });
    }

    const existingSubmission = await Submission.findOne({
      assignment: assignmentId,
      student: req.user.id
    });

    const submissionId = existingSubmission?._id || new mongoose.Types.ObjectId();
    const uploadedAssets = await uploadSubmissionAssets({
      faculty,
      assignmentName: assignment.title,
      studentName: student.name,
      rollNumber,
      zipFile,
      imageFiles,
      readmeText
    });

    const badges = ['COMPLETE_SUBMISSION'];
    const deadlineObj = new Date(assignment.deadline);
    const submittedAt = new Date();
    const diffHours = (deadlineObj.getTime() - submittedAt.getTime()) / (1000 * 60 * 60);

    if (diffHours >= 24) badges.push('EARLY_BIRD');
    else if (diffHours >= 0) badges.push('ON_TIME');
    else badges.push('LATE_SUBMISSION');

    const submission = existingSubmission || new Submission({
      _id: submissionId,
      assignment: assignmentId,
      student: req.user.id
    });

    submission.assignment = assignmentId;
    submission.student = req.user.id;
    submission.studentName = student.name;
    submission.facultyId = faculty._id;
    submission.rollNumber = rollNumber;
    submission.prnNumber = (prnNumber || '').trim();
    submission.teammates = teammateIds;
    submission.githubUrl = githubUrl || '';
    submission.githubLink = githubUrl || '';
    submission.zipUrl = uploadedAssets.zipUrl;
    submission.zipFileUrl = uploadedAssets.zipUrl;
    submission.zipStorageKey = uploadedAssets.zipStorageKey;
    submission.readmeText = readmeText;
    submission.readmeUrl = uploadedAssets.readmeUrl;
    submission.readmeStorageKey = uploadedAssets.readmeStorageKey;
    submission.imageUrls = uploadedAssets.imageUrls;
    submission.screenshots = uploadedAssets.imageUrls;
    submission.imageStorageKeys = uploadedAssets.imageStorageKeys;
    submission.storageType = uploadedAssets.storageType;
    submission.submissionDate = submittedAt;
    submission.status = 'active';
    submission.manualOverride = false;
    submission.badges = badges;

    await submission.save();
    res.json(normalizeSubmission(submission));
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: err.message || 'Server error' });
  }
});

router.post('/github-stats', authMiddleware, async (req, res) => {
  try {
    const { githubLink, githubUrl } = req.body;
    const resolvedLink = (githubUrl || githubLink || '').trim();

    if (!resolvedLink) {
      return res.status(400).json({ message: 'GitHub URL is required' });
    }

    const cleanLink = resolvedLink.replace(/\/$/, '').replace(/\.git$/, '');
    const parts = cleanLink.split('/');
    const repoName = parts[parts.length - 1];
    const ownerName = parts[parts.length - 2];

    if (!repoName || !ownerName || !resolvedLink.includes('github.com')) {
      return res.status(400).json({ message: 'Invalid GitHub URL format' });
    }

    try {
      const repoResponse = await axios.get(`https://api.github.com/repos/${ownerName}/${repoName}`);
      const contributorsResponse = await axios.get(`https://api.github.com/repos/${ownerName}/${repoName}/contributors`);

      res.json({
        name: repoResponse.data.name,
        lastCommitDate: repoResponse.data.pushed_at,
        contributors: contributorsResponse.data.map((contributor) => contributor.login)
      });
    } catch (apiErr) {
      console.error('GitHub API Error:', apiErr.response?.data?.message || apiErr.message);
      res.json({
        name: repoName,
        lastCommitDate: null,
        contributors: [],
        error: 'Failed to fetch some GitHub stats (rate limit or invalid repo)'
      });
    }
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ message: 'Error parsing GitHub data' });
  }
});

router.get('/', authMiddleware, async (req, res) => {
  try {
    let submissions = [];

    if (req.user.role === 'faculty') {
      const assignments = await Assignment.find().populate('classroom');
      const assignmentIds = assignments
        .filter((assignment) => assignment.classroom?.faculty?.toString() === req.user.id)
        .map((assignment) => assignment._id);

      submissions = await Submission.find({ assignment: { $in: assignmentIds } })
        .populate('student', 'name email')
        .populate('teammates', 'name email');
    } else {
      submissions = await Submission.find({
        $or: [{ student: req.user.id }, { teammates: req.user.id }]
      }).populate('student', 'name email');
    }

    res.json(submissions.map(normalizeSubmission));
  } catch (err) {
    console.error(err.message);
    res.status(500).send('Server error');
  }
});

router.get('/assignment/:assignmentId', authMiddleware, facultyMiddleware, async (req, res) => {
  try {
    const assignment = await getAssignmentWithAccessCheck(req.params.assignmentId, req.user.id);
    if (!assignment) {
      return res.status(404).json({ message: 'Assignment not found' });
    }

    const submissions = await Submission.find({ assignment: req.params.assignmentId })
      .populate('student', 'name email')
      .populate('teammates', 'name email');

    res.json(submissions.map(normalizeSubmission));
  } catch (err) {
    const statusCode = err.message === 'Not authorized to access submissions for this assignment' ? 403 : 500;
    console.error(err.message);
    res.status(statusCode).json({ message: err.message || 'Server error' });
  }
});

router.get('/me/:assignmentId', authMiddleware, async (req, res) => {
  try {
    const submission = await Submission.findOne({
      assignment: req.params.assignmentId,
      $or: [
        { student: req.user.id },
        { teammates: req.user.id }
      ]
    });

    if (!submission) {
      return res.status(404).json({ message: 'No submission found' });
    }

    res.json(normalizeSubmission(submission));
  } catch (err) {
    console.error(err.message);
    res.status(500).send('Server error');
  }
});

router.get('/detail/:id', authMiddleware, async (req, res) => {
  try {
    const submission = await Submission.findById(req.params.id)
      .populate('student', 'name email')
      .populate('teammates', 'name email');

    if (!submission) {
      return res.status(404).json({ message: 'Submission not found' });
    }

    const isOwner = submission.student?._id?.toString() === req.user.id;
    const isTeammate = (submission.teammates || []).some((teammateId) => teammateId.toString() === req.user.id);

    if (req.user.role === 'student' && !isOwner && !isTeammate) {
      return res.status(403).json({ message: 'Not authorized' });
    }

    res.json(normalizeSubmission(submission));
  } catch (err) {
    console.error(err.message);
    res.status(500).send('Server error');
  }
});

router.put('/:id/evaluate', authMiddleware, facultyMiddleware, async (req, res) => {
  try {
    const { evaluations } = req.body;
    const submission = await Submission.findById(req.params.id)
      .populate({
        path: 'assignment',
        populate: { path: 'classroom' }
      })
      .populate('student', 'name email')
      .populate('teammates', 'name email');

    if (!submission) {
      return res.status(404).json({ message: 'Submission not found' });
    }

    if (submission.assignment?.classroom?.faculty?.toString() !== req.user.id) {
      return res.status(403).json({ message: 'Not authorized' });
    }

    if (!evaluations || !Array.isArray(evaluations) || evaluations.length === 0) {
      return res.status(400).json({ message: 'evaluations array is required' });
    }

    // Validate that all evaluations have marks
    for (const ev of evaluations) {
      if (ev.marks === undefined || ev.marks === null || ev.marks === '') {
        return res.status(400).json({ message: 'Marks are required for each student' });
      }
    }

    // Build the evaluations array with student names
    const allStudents = [
      submission.student,
      ...(submission.teammates || [])
    ].filter(Boolean);

    submission.evaluations = evaluations.map((ev) => {
      const matchedStudent = allStudents.find(
        (s) => s._id.toString() === ev.studentId
      );
      return {
        student: ev.studentId,
        studentName: matchedStudent?.name || 'Unknown',
        marks: Number(ev.marks),
        feedback: ev.feedback || ''
      };
    });

    // Keep legacy fields in sync using the primary submitter's evaluation
    const submitterEval = evaluations.find(
      (ev) => ev.studentId === submission.student?._id?.toString()
    );
    if (submitterEval) {
      submission.marks = Number(submitterEval.marks);
      submission.feedback = submitterEval.feedback || '';
    } else if (evaluations.length > 0) {
      submission.marks = Number(evaluations[0].marks);
      submission.feedback = evaluations[0].feedback || '';
    }

    await submission.save();
    res.json(normalizeSubmission(submission));
  } catch (err) {
    console.error(err.message);
    res.status(500).send('Server error');
  }
});

router.put('/override/:assignmentId', authMiddleware, facultyMiddleware, async (req, res) => {
  try {
    const { rollNumber, isSubmitted } = req.body;
    const assignment = await Assignment.findById(req.params.assignmentId).populate('classroom');

    if (!assignment || assignment.classroom.faculty.toString() !== req.user.id) {
      return res.status(403).json({ message: 'Not authorized' });
    }

    let submission = await Submission.findOne({ assignment: req.params.assignmentId, rollNumber });

    if (isSubmitted) {
      if (!submission) {
        submission = new Submission({
          assignment: req.params.assignmentId,
          studentName: `Offline (${rollNumber})`,
          facultyId: assignment.classroom.faculty,
          rollNumber,
          manualOverride: true,
          githubUrl: '',
          githubLink: 'Offline/Override',
          zipUrl: '',
          zipFileUrl: '',
          imageUrls: [],
          screenshots: [],
          readmeText: 'Manually marked as submitted by faculty.',
          readmeUrl: '',
          storageType: 'manual',
          submissionDate: new Date(),
          status: 'active'
        });
        await submission.save();
      }

      return res.json(normalizeSubmission(submission));
    }

    if (submission) {
      await Submission.findByIdAndDelete(submission._id);
    }

    return res.json({ message: 'Submission removed' });
  } catch (err) {
    console.error(err.message);
    res.status(500).send('Server error');
  }
});

module.exports = router;
