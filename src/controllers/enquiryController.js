import Enquiry from '../models/Enquiry.js';

export async function createEnquiry(req, res) {
  const { name, email, message } = req.body;
  if (!name || !email || !message) return res.status(400).json({ message: 'Name, email and message are required.' });
  const enquiry = await Enquiry.create(req.body);
  res.status(201).json({ message: 'Enquiry submitted successfully.', enquiry });
}
